// src/lib/hudTypes.ts — the border effect settings from the website's own
// src/lib/hudTypes.ts, for components/BorderEffect.tsx and SceneElements.tsx.

export type BorderEffectStyle = 'none' | 'glow' | 'chase' | 'rainbowChase';

export interface BorderEffectCfg {
  style: BorderEffectStyle;
  color1: string;
  color2: string;
  width: number;
  speed: number;
  fadeIn: boolean;
  position?: 'inside' | 'outside';
}
