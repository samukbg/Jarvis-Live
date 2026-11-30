// A streamer's validation error (FastAPI 422) lists each problem with the request's own values
// ("input"): an /offer body carries the Gemini key this server filled in. Older avatar servers
// still send them: keep where and what, drop the values.
export function withoutEchoedInput(data) {
  if (!data || !Array.isArray(data.detail)) return data;
  return { ...data, detail: data.detail.map((d) => (d && typeof d === 'object' ? { loc: d.loc, msg: d.msg, type: d.type } : d)) };
}
