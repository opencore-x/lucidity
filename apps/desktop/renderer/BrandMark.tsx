import mark from '../../../packages/shared/assets/brand/lucidity-mark-chalk.svg';

export function BrandMark({ size = 24 }: { size?: number }) {
  return <img className="brand-mark" src={mark} width={size} height={size * 74 / 75} alt="" aria-hidden="true" />;
}
