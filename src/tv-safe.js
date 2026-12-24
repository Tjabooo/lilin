// What a TV can be handed as a file. A phone or browser decides for itself what it plays; a TV reached over AirPlay or
// the Apple TV remote never says, it just shows nothing (or only plays the sound). So only what every such TV plays goes
// out as a file: MP4 with 8-bit H.264 or HEVC labelled hvc1, and AAC, MP3 or Dolby sound. Anything else goes as the live
// H.264 stream (phone-stream.js). Pure: video and audio are ffprobe's streams.
const CONTAINERS = ['mp4', 'm4v', 'mov'];
const AUDIO = ['aac', 'mp3', 'ac3', 'eac3', 'alac'];
const PIXELS = { h264: ['yuv420p', 'yuvj420p'], hevc: ['yuv420p', 'yuvj420p', 'yuv420p10le'] };

export function tvPlays({ ext, video, audio }) {
  if (!CONTAINERS.includes(String(ext || '').toLowerCase()) || !video) return false;
  if (!PIXELS[video.codec_name]?.includes(video.pix_fmt)) return false;
  if (video.codec_name === 'hevc' && video.codec_tag_string !== 'hvc1') return false; // Apple's players refuse hev1
  return !audio || AUDIO.includes(audio.codec_name);
}

// The live stream's quality: the one the viewer's connection was given, else 1080p.
export const tvQuality = (q) => (['1080', '720', '480'].includes(String(q)) ? String(q) : '1080');
