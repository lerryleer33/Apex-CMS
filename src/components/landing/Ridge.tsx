export type Light = 'Dawn' | 'Noon' | 'Night';
export const LIGHTS: Light[] = ['Dawn', 'Noon', 'Night'];

/** The sample cover image. Decorative wherever it appears: the text beside it carries the meaning. */
export function Ridge({ light, fit = 'cover' }: { light: Light; fit?: 'cover' | 'contain' }) {
  return (
    <img src={`/assets/landing/ridge-${light.toLowerCase()}.webp`} width={1280} height={720} alt=""
      draggable={false} style={{ objectFit: fit }} />
  );
}
