// Clave estable de un clip del feed (el mismo video puede salir con otro tramo).
export function getReelClipKey(clip) {
  return clip ? `${clip.id || ''}:${clip.videoId}:${clip.startSec || 0}` : null;
}
