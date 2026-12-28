// Inline SVG icons, so nothing depends on the car's fonts (Tesla's browser lacks many symbol/emoji glyphs).
const P = {
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>',
  back10: '<path d="M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"/>',
  fwd30: '<path d="M12 5V1l5 5-5 5V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z"/>',
  fullscreen: '<path d="M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z"/>',
  close: '<path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6z"/>',
  chevronLeft: '<path d="M15.4 5 14 3.6 5.6 12l8.4 8.4 1.4-1.4-7-7z"/>',
  up: '<path d="M12 4 4 12l1.4 1.4L11 7.8V20h2V7.8l5.6 5.6L20 12z"/>',
  down: '<path d="m12 20 8-8-1.4-1.4-5.6 5.6V4h-2v12.2l-5.6-5.6L4 12z"/>',
};
export function icon(name, size = 32) {
  const s = document.createElement('span');
  s.className = 'icon';
  s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="currentColor" aria-hidden="true">${P[name]}</svg>`;
  return s;
}

// Replace emoji that addons put in stream titles with plain text, drop the rest.
const EMOJI_TEXT = { '👤': 'Seeds ', '💾': '', '⚙️': '', '⚙': '', '🔗': '', '📺': '', '🎞️': '', '🔊': '', '🌐': '', '⚡': '', '☁️': '', '✅': '', '❌': '' };
export function plainText(str) {
  if (!str) return '';
  let out = str;
  for (const [k, v] of Object.entries(EMOJI_TEXT)) out = out.split(k).join(v);
  // regional-indicator flag pairs -> country code, e.g. 🇬🇧 -> GB
  out = out.replace(/([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu, (_, a, b) =>
    String.fromCharCode(a.codePointAt(0) - 0x1F1E6 + 65, b.codePointAt(0) - 0x1F1E6 + 65));
  out = out.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '');
  return out.replace(/[ \t]{2,}/g, ' ');
}
