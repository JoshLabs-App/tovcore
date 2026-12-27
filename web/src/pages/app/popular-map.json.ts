import { songs, byArtist, artistUrl } from '../../lib/songs';
import { artistEn } from '../../lib/i18n';
import { artistPortrait } from '../../lib/artist-portraits';
export function GET() {
  return new Response(JSON.stringify({
    songs: Object.fromEntries(songs.map(s => [s.id, s.artist])),
    artists: Object.fromEntries([...byArtist].map(([name, list]) => {
      const pt = artistPortrait(name);
      return [name, { name, en: artistEn(name) || name, url: artistUrl(name), count: list.length, ...(pt ? { avatar: pt.avatar } : {}) }];
    })),
  }), { headers: { 'content-type': 'application/json' } });
}
