# SPDX-FileCopyrightText: 2026 Goodsize Inc.
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0

"""Keeps the avatar's video sharp: aiortc's H.264 settings suit webcams, not a talking head.

Measured on a live-avatar call (2026-12-01, no packet loss): the 1280x720 avatar arrived
at ~300 kbps, a keyframe every ~10 s. aiortc encodes at an average bitrate that starts at 1 Mbps,
floors at 0.5 Mbps and follows the browser's REMB. A mostly still face undershoots its target and
the browser caps REMB at ~1.5x what arrives, so the target spirals to the floor; each move of more
than 10% also rebuilt x264 (one more keyframe, at the lower rate). REMB isn't even a congestion
signal here: frames come from the renderer in bursts when it runs late, and Chrome's delay-based
estimate read that as congestion (297 kbps estimated while 559 kbps arrived without a loss).

Here x264 encodes at a constant quality (CRF 23) under a bitrate cap (2.5 Mbps): a still face
costs few bits (~0.6 Mbps measured) at the same quality as a moving one. On a talking-head clip,
at the same ~0.95 Mbps as aiortc's average-bitrate mode, the worst frame was 7 dB better
(47.7 vs 40.2 dB PSNR). The cap follows packet loss, as the browser's receiver reports give it:
5% or more for 3 s lowers it to 70% of what is being sent (never below 0.6 Mbps); 15 s of clean
reports raise it back by half, up to the start. Each move rebuilds x264 (a keyframe: PyAV can't
change the cap of a running encoder), at least 10 s apart. AVATAR_VIDEO_CRF and
AVATAR_VIDEO_KBPS_START / _MIN tune it. VP8 (only for a browser without H.264) keeps aiortc's
encoder, with higher limits.
"""

import fractions
import hashlib
import inspect
import os
import time
from collections import deque

from avaturn_live_streamer.core.logs import get_logger

_LOGGER = get_logger()
_INSTALLED = False
_SETTINGS: tuple[int, int, int] | None = None  # h264_settings() when installed
_now = time.monotonic

_LOSSY = 0.05  # a receiver report losing this share of packets, or more…
_LOSSY_S = 3.0  # …for this long lowers the cap
_CLEAN = 0.01  # reports at or under this share…
_CLEAN_S = 15.0  # …for this long raise it again
_SETTLE_S = 10.0  # at least this long between two moves
_RATE_WINDOW_S = 2.0
# sha256 (first 16 hex) of the aiortc H264Encoder._encode_frame source that _encode_frame copies:
# the same in aiortc 1.14.0 and 1.15.0 (a Windows install gets 1.15).
_KNOWN_ENCODE_FRAME = {"d93057b16ce7b32d"}


def _env_int(name: str, default: int, low: int, high: int) -> int:
    try:
        return max(low, min(int(os.environ.get(name, "")), high))
    except ValueError:
        return default


def h264_settings() -> tuple[int, int, int]:
    """(crf, start cap, min cap), the caps in bits per second, the start at least the min."""
    crf = _env_int("AVATAR_VIDEO_CRF", 23, 16, 35)
    low = _env_int("AVATAR_VIDEO_KBPS_MIN", 600, 200, 20_000) * 1000
    start = max(low, _env_int("AVATAR_VIDEO_KBPS_START", 2500, 200, 20_000) * 1000)
    return crf, start, low


class CapControl:
    """The x264 bitrate cap of one outbound stream, moved by the packet loss the browser reports.

    `reported_loss` runs on the event loop (RTCP), `next_cap` / `sent` on aiortc's encoder thread:
    they only share plain attributes.
    """

    def __init__(self, start: int, low: int, now: float) -> None:
        self.cap, self.start, self.low = start, start, low
        self.changed_at = now
        self._sent: deque[tuple[float, int]] = deque()
        self._lossy_since: float | None = None
        self._clean_since: float | None = None

    def sent(self, now: float, bits: int) -> None:
        self._sent.append((now, bits))
        while self._sent and now - self._sent[0][0] > _RATE_WINDOW_S:
            self._sent.popleft()

    def rate(self, now: float) -> float:
        """Bits per second sent over the last couple of seconds (0 before there's a window)."""
        if not self._sent or now - self._sent[0][0] < _RATE_WINDOW_S / 2:
            return 0.0
        return sum(b for _, b in self._sent) / max(now - self._sent[0][0], 1e-3)

    def reported_loss(self, now: float, fraction: float) -> None:
        """One receiver report: the share of packets lost since the last one."""
        if fraction >= _LOSSY:
            self._clean_since = None
            self._lossy_since = self._lossy_since if self._lossy_since is not None else now
        elif fraction <= _CLEAN:
            self._lossy_since = None
            self._clean_since = self._clean_since if self._clean_since is not None else now
        else:
            self._lossy_since = self._clean_since = None

    def next_cap(self, now: float) -> int | None:
        """A new cap, or None to keep the running encoder."""
        if now - self.changed_at < _SETTLE_S:
            return None
        lossy, clean = self._lossy_since, self._clean_since
        if lossy is not None and now - lossy >= _LOSSY_S:
            sending = self.rate(now) or self.cap
            cap = max(self.low, int(min(self.cap, sending) * 0.7))
            return cap if cap < self.cap * 0.9 else None
        if clean is not None and now - clean >= _CLEAN_S and self.cap < self.start:
            return min(self.start, int(self.cap * 1.5))
        return None

    def move(self, cap: int, now: float) -> None:
        self.cap, self.changed_at = cap, now
        self._lossy_since = self._clean_since = None


def _encode_frame(self, frame, force_keyframe):
    """aiortc's H264Encoder._encode_frame (1.14/1.15), with CRF under a cap instead of an average bitrate."""
    import av
    from aiortc.codecs import h264

    crf, start, low = _SETTINGS or h264_settings()
    now = _now()
    control = self.__dict__.get("_avatar_cap")
    if control is None:
        control = self._avatar_cap = CapControl(start, low, now)

    if self.codec and (frame.width != self.codec.width or frame.height != self.codec.height):
        self.buffer_data = b""
        self.buffer_pts = None
        self.codec = None
    if self.codec is not None:
        cap = control.next_cap(now)
        if cap is not None:
            _LOGGER.info("avatar video cap", kbps=cap // 1000, was_kbps=control.cap // 1000, sent_kbps=int(control.rate(now)) // 1000)
            control.move(cap, now)
            self.buffer_data = b""
            self.buffer_pts = None
            self.codec = None

    if force_keyframe:
        frame.pict_type = av.video.frame.PictureType.I
    else:
        # reset the picture type, otherwise no B-frames are produced
        frame.pict_type = av.video.frame.PictureType.NONE

    if self.codec is None:
        self.codec = av.CodecContext.create("libx264", "w")
        self.codec.width = frame.width
        self.codec.height = frame.height
        self.codec.pix_fmt = "yuv420p"
        self.codec.framerate = fractions.Fraction(h264.MAX_FRAME_RATE, 1)
        self.codec.time_base = fractions.Fraction(1, h264.MAX_FRAME_RATE)
        kbps = f"{control.cap // 1000}k"
        self.codec.options = {
            "level": "31",
            "tune": "zerolatency",
            "crf": str(crf),
            "maxrate": kbps,
            "bufsize": kbps,
        }
        self.codec.profile = "Baseline"

    data_to_send = b""
    for package in self.codec.encode(frame):
        data_to_send += bytes(package)
    control.sent(now, len(data_to_send) * 8)

    if data_to_send:
        yield from self._split_bitstream(data_to_send)


def report_loss(sender, packet) -> None:
    """Hands a receiver report's packet loss for this sender's stream to its encoder's cap control."""
    reports = getattr(packet, "reports", None)
    control = getattr(getattr(sender, "_RTCRtpSender__encoder", None), "_avatar_cap", None)
    if not reports or control is None:
        return
    for report in reports:
        if report.ssrc == sender._ssrc:
            control.reported_loss(_now(), report.fraction_lost / 256)


def _with_loss_reports(original):
    async def handle_rtcp_packet(self, packet):
        await original(self, packet)
        try:
            report_loss(self, packet)
        except Exception:
            _LOGGER.debug("avatar video: unreadable receiver report", exc_info=True)

    return handle_rtcp_packet


def _source_id(fn) -> str:
    try:
        return hashlib.sha256(inspect.getsource(fn).encode()).hexdigest()[:16]
    except (OSError, TypeError):
        return ""


def install_encoder_tuning() -> None:
    """Idempotently tunes aiortc's video encoders. Never raises: aiortc's defaults stay then."""
    global _INSTALLED, _SETTINGS
    if _INSTALLED:
        return
    _INSTALLED = True
    try:
        import aiortc
        from aiortc.codecs import h264, vpx
        from aiortc.rtcrtpsender import RTCRtpSender

        # VP8 keeps aiortc's encoder: higher limits than its 0.25 to 1.5 Mbps.
        vpx.DEFAULT_BITRATE, vpx.MIN_BITRATE, vpx.MAX_BITRATE = 1_500_000, 800_000, 2_500_000
        # The CRF encoder copies aiortc's method: a version that changed it keeps its own.
        if _source_id(h264.H264Encoder._encode_frame) not in _KNOWN_ENCODE_FRAME:
            _LOGGER.warning("aiortc's H.264 encoder changed: it keeps its average bitrate", aiortc=aiortc.__version__)
            return
        crf, start, low = _SETTINGS = h264_settings()
        h264.H264Encoder._encode_frame = _encode_frame
        RTCRtpSender._handle_rtcp_packet = _with_loss_reports(RTCRtpSender._handle_rtcp_packet)
        _LOGGER.info("avatar video", crf=crf, cap_kbps=start // 1000, min_kbps=low // 1000, aiortc=aiortc.__version__)
    except Exception:
        _LOGGER.warning("Could not tune aiortc's video encoders", exc_info=True)
