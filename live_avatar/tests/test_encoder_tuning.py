import fractions

import av
import numpy as np
from aiortc.codecs import h264

from avaturn_live_streamer.localrtc import encoder_tuning
from avaturn_live_streamer.localrtc.encoder_tuning import (
    CapControl,
    h264_settings,
    install_encoder_tuning,
)

FPS = 25


def _frames(n, start=0, noisy=False):
    """1280x720 frames: a still scene with a slowly moving face-sized shape, or pure noise."""
    rng = np.random.default_rng(7)
    y, x = np.mgrid[0:720, 0:1280]
    base = ((x * 255 // 1280 + y * 128 // 720) % 256).astype(np.uint8)
    for i in range(start, start + n):
        if noisy:
            img = rng.integers(0, 255, size=(720, 1280, 3), dtype=np.uint8)
        else:
            img = np.stack([base, base // 2 + 40, 255 - base], axis=-1)
            cx, cy = 640 + int(40 * np.sin(i / 6)), 360 + int(20 * np.cos(i / 9))
            img[cy - 120 : cy + 120, cx - 90 : cx + 90] = (200, 160, 140)
        frame = av.VideoFrame.from_ndarray(img, format="rgb24").reformat(format="yuv420p")
        frame.pts = i * 90_000 // FPS
        frame.time_base = fractions.Fraction(1, 90_000)
        yield frame


def _nal_types(payloads):
    """NAL unit types in aiortc's RTP payloads (single NAL, STAP-A or FU-A start fragments)."""
    types = []
    for p in payloads:
        kind = p[0] & 0x1F
        if kind == 28 and p[1] & 0x80:
            types.append(p[1] & 0x1F)
        elif kind == 24:
            i = 1
            while i + 2 < len(p):
                size = int.from_bytes(p[i : i + 2], "big")
                types.append(p[i + 2] & 0x1F)
                i += 2 + size
        elif kind < 24:
            types.append(kind)
    return types


class _Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def _encode(encoder, frames, clock, remb=None):
    """Bits sent and IDR frames, one frame every 40 ms of the fake clock (REMB set before each)."""
    bits = idr = 0
    for frame in frames:
        if remb is not None:
            encoder.target_bitrate = remb
        payloads, _ts = encoder.encode(frame)
        bits += sum(len(p) for p in payloads) * 8
        idr += 5 in _nal_types(payloads)
        clock.t += 1 / FPS
    return bits, idr


def test_settings_default_and_env(monkeypatch):
    assert h264_settings() == (23, 2_500_000, 600_000)
    monkeypatch.setenv("AVATAR_VIDEO_CRF", "21")
    monkeypatch.setenv("AVATAR_VIDEO_KBPS_MIN", "1500")
    monkeypatch.setenv("AVATAR_VIDEO_KBPS_START", "900")  # below the floor: the floor wins
    assert h264_settings() == (21, 1_500_000, 1_500_000)
    monkeypatch.setenv("AVATAR_VIDEO_CRF", "nope")
    assert h264_settings()[0] == 23


def _control():
    return CapControl(2_500_000, 600_000, now=0.0)


def _feed(c, seconds, sent_kbps, loss, t0):
    """A frame of sent_kbps every 40 ms and a receiver report with this loss every second."""
    moves = []
    t = t0
    n = 0
    while t < t0 + seconds:
        if n % FPS == 0:
            c.reported_loss(t, loss)
        cap = c.next_cap(t)
        if cap is not None:
            moves.append((round(t - t0, 2), cap))
            c.move(cap, t)
        c.sent(t, sent_kbps * 1000 // FPS)
        t += 1 / FPS
        n += 1
    return moves, t


def test_a_clean_stream_keeps_its_cap_whatever_the_browser_estimates():
    # REMB isn't read: Chrome estimated 297 kbps for 559 kbps arriving without a loss.
    c = _control()
    moves, _t = _feed(c, 60, sent_kbps=600, loss=0.0, t0=0.0)
    assert moves == []
    assert c.cap == 2_500_000


def test_sustained_loss_lowers_the_cap_below_what_is_sent_never_below_the_floor():
    c = _control()
    _m, t = _feed(c, 12, sent_kbps=1500, loss=0.0, t0=0.0)
    moves, t = _feed(c, 6, sent_kbps=1500, loss=0.08, t0=t)
    assert len(moves) == 1 and 3.0 <= moves[0][0] < 3.2
    assert 1_000_000 <= moves[0][1] <= 1_060_000  # 70% of the ~1.5 Mbps sent
    _m, t = _feed(c, 11, sent_kbps=1000, loss=0.08, t0=t)
    assert c.cap == 700_000
    _m, t = _feed(c, 11, sent_kbps=700, loss=0.08, t0=t)
    assert c.cap == 600_000  # the floor
    moves, t = _feed(c, 11, sent_kbps=600, loss=0.08, t0=t)
    assert moves == []


def test_short_or_light_loss_and_recent_moves_change_nothing():
    c = _control()
    _m, t = _feed(c, 12, sent_kbps=1500, loss=0.0, t0=0.0)
    moves, t = _feed(c, 2, sent_kbps=1500, loss=0.2, t0=t)  # 2 s: not yet
    assert moves == []
    moves, t = _feed(c, 20, sent_kbps=1500, loss=0.03, t0=t)  # NACK repairs a little loss
    assert moves == []
    moves, _t = _feed(_control(), 9, sent_kbps=1500, loss=0.2, t0=0.0)  # within 10 s of the start
    assert moves == []


def test_clean_reports_raise_the_cap_back_to_the_start():
    c = _control()
    c.move(800_000, 0.0)
    moves, t = _feed(c, 16, sent_kbps=700, loss=0.0, t0=0.0)
    assert len(moves) == 1 and moves[0][1] == 1_200_000  # by half, after 15 s of clean reports
    _m, t = _feed(c, 16, sent_kbps=900, loss=0.0, t0=t)
    _m, t = _feed(c, 16, sent_kbps=900, loss=0.0, t0=t)
    assert c.cap == 2_500_000


def test_receiver_reports_reach_the_cap_control_of_their_own_stream():
    from aiortc.rtp import RtcpReceiverInfo, RtcpRrPacket

    class Sender:
        _ssrc = 1234

    sender, control = Sender(), _control()
    sender._RTCRtpSender__encoder = type("Encoder", (), {})()
    sender._RTCRtpSender__encoder._avatar_cap = control
    info = lambda ssrc, lost: RtcpReceiverInfo(ssrc=ssrc, fraction_lost=lost, packets_lost=0, highest_sequence=0, jitter=0, lsr=0, dlsr=0)  # noqa: E731
    encoder_tuning.report_loss(sender, RtcpRrPacket(ssrc=1, reports=[info(999, 255), info(1234, 26)]))
    assert control._lossy_since is not None  # 26/256 = 10% for this stream; the other is ignored
    encoder_tuning.report_loss(sender, RtcpRrPacket(ssrc=1, reports=[info(1234, 0)]))
    assert control._lossy_since is None and control._clean_since is not None
    encoder_tuning.report_loss(Sender(), RtcpRrPacket(ssrc=1, reports=[info(1234, 0)]))  # no encoder yet


def _encoder(monkeypatch):
    clock = _Clock()
    monkeypatch.setattr(encoder_tuning, "_now", clock)
    install_encoder_tuning()
    return h264.H264Encoder(), clock


def test_a_still_scene_streams_at_constant_quality_without_new_keyframes(monkeypatch):
    encoder, clock = _encoder(monkeypatch)
    bits, idr = _encode(encoder, _frames(4 * FPS), clock, remb=300_000)  # REMB is not read
    assert idr == 1  # the stream's first frame only
    assert encoder._avatar_cap.cap == 2_500_000
    assert bits / 4 < 2_500_000


def test_the_cap_holds_and_loss_rebuilds_x264_lower(monkeypatch):
    encoder, clock = _encoder(monkeypatch)
    bits, _idr = _encode(encoder, _frames(11 * FPS, noisy=True), clock)
    rate = bits / 11
    assert 1_500_000 < rate < 3_300_000  # noise wants far more: held near the 2.5 Mbps cap
    codec = encoder.codec
    encoder._avatar_cap.reported_loss(clock.t, 0.1)
    bits, idr = _encode(encoder, _frames(5 * FPS, start=11 * FPS, noisy=True), clock)
    assert encoder.codec is not codec
    assert 600_000 <= encoder._avatar_cap.cap < 2_000_000
    assert idr >= 1


def test_a_new_frame_size_still_starts_a_new_stream(monkeypatch):
    encoder, clock = _encoder(monkeypatch)
    _encode(encoder, _frames(3), clock)
    small = av.VideoFrame.from_ndarray(np.zeros((360, 640, 3), np.uint8), format="rgb24").reformat(format="yuv420p")
    small.pts, small.time_base = 3 * 90_000 // FPS, fractions.Fraction(1, 90_000)
    payloads, _ts = encoder.encode(small)
    assert encoder.codec.width == 640
    assert 5 in _nal_types(payloads)
