// Subtitle helpers: fetch SRT/VTT, convert SRT to WebVTT, return a blob URL for <track>.

export function srtToVtt(text) {
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  if (text.startsWith('WEBVTT')) return text;
  const body = text
    // 00:00:01,000 --> 00:00:02,000  =>  00:00:01.000 --> 00:00:02.000
    .replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2')
    // drop numeric cue indexes on their own line before a timing line
    .replace(/^\d+\n(?=\d{1,2}:\d{2}:\d{2}\.\d+ -->)/gm, '')
    // basic ASS-style tags that sometimes leak into SRT
    .replace(/\{\\[^}]*\}/g, '');
  return 'WEBVTT\n\n' + body + '\n';
}

export async function loadSubtitle(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Subtitle download failed (${r.status})`);
  const buf = await r.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { text = new TextDecoder('windows-1252').decode(buf); }
  const vtt = srtToVtt(text);
  return URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
}
