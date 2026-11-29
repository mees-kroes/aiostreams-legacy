// Stand-ins for box features Chromium 63 lacks, each in an @supports block so
// engines that have the feature never see them.
//
//   aspect-ratio (Chrome 88): a floated ::before with padding-top as a percentage
//     of the width holds the box open, as before aspect-ratio. Cards and posters
//     keep their artwork absolutely positioned inside, so that is enough for them.
//     A pseudo-element with aspect-ratio (the episode card's focus frame, an empty
//     absolute box as wide as its card) gets that padding-top itself.
//   backdrop-filter (Chrome 76): no blur, so the see-through panel gets a near-solid
//     dark background instead and its text stays readable over artwork.
//
// Not in @supports, because it is right in every engine:
//
//   -webkit-mask-composite with one keyword for several mask layers (standard
//     mask-composite came in Chrome 120): the old WebKit rule composites every
//     layer with its keyword, the bottom one too, against an empty mask, so
//     `source-in` on two layers left nothing (the title page's backdrop vanished).
//     The bottom layer gets source-over: `source-in, source-over`. Engines with
//     the standard property ignore the bottom layer's keyword, so nothing changes there.
import type { AtRule, Declaration, Rule } from 'postcss';
import { splitTopLevel } from './css-text';
import { postcss } from './postcss';

export const NO_ASPECT_RATIO = 'not (aspect-ratio: 1 / 1)';
export const NO_BACKDROP_FILTER =
  'not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))';

/** The background a see-through panel gets without backdrop-filter (the theme's gray-950). */
const SOLID_PANEL = 'rgba(var(--color-gray-950), 0.94)';

/** `16/9` -> 56.25 (height as a percentage of width); null when not a ratio. */
export function ratioPercent(value: string): number | null {
  const [width, height = '1'] = value.split('/').map((part) => part.trim());
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0) || !(h > 0)) return null;
  return Math.round((h / w) * 1e6) / 1e4;
}

/** Selectors that end in a pseudo-element can't take another one. */
function endsInPseudoElement(selector: string): boolean {
  return /::?(before|after|first-line|first-letter|placeholder|selection|backdrop|-webkit-[\w-]+)$/i.test(
    selector.trim()
  );
}

/** The aspect-ratio stand-in for `rule`, or null when the value is not a ratio. */
export function aspectRatioStandIn(rule: Rule, value: string): AtRule | null {
  const percent = ratioPercent(value);
  if (percent === null) return null;
  const selectors = rule.selectors.filter((s) => !endsInPseudoElement(s));
  const pseudoElements = rule.selectors.filter(endsInPseudoElement);
  const block = postcss.atRule({ name: 'supports', params: NO_ASPECT_RATIO });
  if (pseudoElements.length) {
    block.append(
      postcss.rule({
        selectors: pseudoElements,
        nodes: [postcss.decl({ prop: 'padding-top', value: `${percent}%` })],
      })
    );
  }
  if (!selectors.length) return block;
  block.append(
    postcss.rule({
      selectors: selectors.map((s) => `${s}::before`),
      nodes: [
        postcss.decl({ prop: 'content', value: "''" }),
        postcss.decl({ prop: 'float', value: 'left' }),
        postcss.decl({ prop: 'padding-top', value: `${percent}%` }),
      ],
    }),
    postcss.rule({
      selectors: selectors.map((s) => `${s}::after`),
      nodes: [
        postcss.decl({ prop: 'content', value: "''" }),
        postcss.decl({ prop: 'display', value: 'block' }),
        postcss.decl({ prop: 'clear', value: 'both' }),
      ],
    })
  );
  return block;
}

/** The backdrop-filter stand-in for `rule`. */
export function backdropStandIn(rule: Rule): AtRule {
  const block = postcss.atRule({ name: 'supports', params: NO_BACKDROP_FILTER });
  block.append(
    postcss.rule({
      selector: rule.selector,
      nodes: [postcss.decl({ prop: 'background-color', value: SOLID_PANEL })],
    })
  );
  return block;
}

/** Number of mask layers a rule's own -webkit-mask-image lists (0 when it has none). */
function maskLayerCount(rule: Rule): number {
  let count = 0;
  rule.each((node) => {
    if (node.type === 'decl' && node.prop.toLowerCase() === '-webkit-mask-image')
      count = splitTopLevel(node.value, ',').length;
  });
  return count;
}

/**
 * The -webkit-mask-composite stand-in for `rule`, put after its last such declaration.
 * Example: `-webkit-mask-image: var(--a), var(--b); -webkit-mask-composite: source-in`
 * gets `-webkit-mask-composite: source-in, source-over` after it.
 */
export function addMaskCompositeStandIn(rule: Rule): void {
  const composites: Declaration[] = [];
  rule.each((node) => {
    if (node.type === 'decl' && node.prop.toLowerCase() === '-webkit-mask-composite') composites.push(node);
  });
  if (!composites.length) return;
  const last = composites[composites.length - 1];
  const keywords = splitTopLevel(last.value, ',');
  const layers = maskLayerCount(rule);
  if (keywords.length !== 1 || layers < 2 || keywords[0].toLowerCase() === 'source-over') return;
  const value = [...Array(layers - 1).fill(keywords[0]), 'source-over'].join(', ');
  last.cloneAfter({ value });
}
