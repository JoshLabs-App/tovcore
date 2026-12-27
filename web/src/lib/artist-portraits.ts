// 音乐人黑白银盐艺术照（avatar 160px 列表/图谱圆像 + hero 640px 音乐人页 2B 暗房渐隐头图），托管在 R2 tovcore-media（dl.tovcore.com/artists/v1/）。
// 合集、诗歌本、唱片厂牌不配人物照，返回 undefined 时各端自动回退为宋版首字圆章与原浅底头图。
import portraitsData from '../../../data/artist-portraits.json';
import { artistProfileName } from './songs';

export interface ArtistPortrait {
  avatar: string;
  hero: string;
}

const PORTRAITS = (portraitsData as { artists: Record<string, ArtistPortrait> }).artists;

export function artistPortrait(name: string): ArtistPortrait | undefined {
  if (!name) return undefined;
  return PORTRAITS[name] ?? PORTRAITS[artistProfileName.get(name) ?? ''];
}
