// Inspect the rendered PCM WAV without decoding a second full AudioBuffer.
export async function inspectWavBlob(blob) {
  if (!blob || typeof blob.arrayBuffer !== "function") throw new Error("No WAV file was supplied.");
  const bytes = await blob.arrayBuffer();
  if (bytes.byteLength < 44) throw new Error("The WAV file is too small to inspect.");
  const view = new DataView(bytes);
  const readTag = offset => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  if (readTag(0) !== "RIFF" || readTag(8) !== "WAVE") throw new Error("The export is not a standard RIFF WAV file.");
  let offset = 12, format = null, channels = 0, sampleRate = 0, bits = 0, blockAlign = 0, dataOffset = -1, dataSize = 0;
  while (offset + 8 <= bytes.byteLength) {
    const tag = readTag(offset), size = view.getUint32(offset + 4, true), start = offset + 8;
    if (start + size > bytes.byteLength) throw new Error("The WAV contains an incomplete data chunk.");
    if (tag === "fmt ") {
      if (size < 16) throw new Error("The WAV format header is incomplete.");
      format = view.getUint16(start, true); channels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true); blockAlign = view.getUint16(start + 12, true);
      bits = view.getUint16(start + 14, true);
    } else if (tag === "data") { dataOffset = start; dataSize = size; }
    offset = start + size + (size % 2);
  }
  if (format !== 1 || bits !== 16 || !channels || !sampleRate || blockAlign !== channels * 2 || dataOffset < 0) {
    throw new Error("Only 16-bit PCM WAV exports can be inspected.");
  }
  const frames = Math.floor(dataSize / blockAlign);
  if (!frames) throw new Error("The WAV contains no audio samples.");
  let peak = 0, sumSquares = 0, sum = 0, clippedSamples = 0, count = 0;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = view.getInt16(dataOffset + frame * blockAlign + channel * 2, true) / 32768;
      const magnitude = Math.abs(sample);
      if (magnitude > peak) peak = magnitude;
      if (sample >= 32767 / 32768 || sample <= -1) clippedSamples++;
      sumSquares += sample * sample; sum += sample; count++;
    }
  }
  const rms = Math.sqrt(sumSquares / count);
  const db = value => value > 0 ? 20 * Math.log10(value) : -Infinity;
  return {
    durationSeconds: frames / sampleRate, sampleRate, channels, bitDepth: bits,
    peak, peakDbfs: db(peak), rms, rmsDbfs: db(rms),
    dcOffset: sum / count, clippedSamples, sampleCount: count
  };
}

export function formatAudioQuality(report) {
  if (!report || !Number.isFinite(report.peakDbfs) || !Number.isFinite(report.rmsDbfs)) return " Export scan could not calculate usable audio levels. ";
  const peak = report.peakDbfs.toFixed(1), rms = report.rmsDbfs.toFixed(1);
  const clipping = report.clippedSamples
    ? " Warning: " + report.clippedSamples.toLocaleString() + " samples reached full scale; lower the master level and render again."
    : " No full-scale clipped samples were detected in the PCM scan.";
  const dc = Math.abs(report.dcOffset) > 0.01 ? " DC offset is noticeable; check the source recording." : "";
  return " Export check: " + report.sampleRate + " Hz, " + report.bitDepth + "-bit WAV; peak " + peak + " dBFS, average RMS " + rms + " dBFS." + clipping + dc;
}
