// CSS Grid fallback for Chromium 56 (Tizen 4.0; CSS Grid arrived in Chrome 57).
// Every generated rule lives strictly inside `@supports not (display: grid)`, so
// Chromium 57+ (M63 / Modern) ignores the entire block with zero regression.
//
// Generated utility fallbacks are inserted BEFORE any pre-existing `@supports not
// (display: grid)` block in the stylesheet, so hand-written overrides for non-uniform
// grids in legacy/css/legacy.css always win by cascade order.
import type { AtRule, ChildNode, Declaration, Node, Root, Rule } from 'postcss';
import { postcss } from './postcss';
import { parsesInM56 } from './selectors';

const SUPPORTS_NOT_GRID = 'not (display: grid)';
const SUPPORTS_NOT_GRID_RE = /not\s*\(\s*display\s*:\s*grid\s*\)/i;
const SINGLE_CLASS = /^\.(?:\\.|[^\s.#[\]:>+~,()\\])+$/;

const REPEAT_COLS_RE = /^repeat\(\s*(\d+)\s*,\s*(?:minmax\(\s*0(?:px)?\s*,\s*1fr\s*\)|1fr)\s*\)$/i;
const SINGLE_MINMAX_RE = /^minmax\(\s*0(?:px)?\s*,\s*1fr\s*\)$/i;
const COL_SPAN_RE = /^span\s+(\d+)(?:\s*\/\s*span\s+\1)?$/i;
const COL_FULL_RE = /^1\s*\/\s*-1$/;
const AUTO_COLS_FR_RE = /^(?:minmax\(\s*0(?:px)?\s*,\s*1fr\s*\)|1fr)$/i;

function isSupportsNotGrid(node: Node): boolean {
  return (
    node.type === 'atrule' &&
    (node as AtRule).name.toLowerCase() === 'supports' &&
    SUPPORTS_NOT_GRID_RE.test((node as AtRule).params)
  );
}

function insideSupportsNotGrid(node: Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (isSupportsNotGrid(p)) return true;
  }
  return false;
}

function mediaOf(rule: Rule): string | null {
  const parent = rule.parent;
  if (!parent) return null;
  if (parent.type === 'root') return '';
  if (parent.type === 'atrule' && (parent as AtRule).name.toLowerCase() === 'media' && parent.parent?.type === 'root') {
    return (parent as AtRule).params;
  }
  return null;
}

function makeRule(selectors: string[], decls: [string, string, boolean?][]): Rule {
  return postcss.rule({
    selectors,
    nodes: decls.map(([prop, value, important]) => postcss.decl({ prop, value, important: !!important })),
  });
}

function doubleClass(sel: string): string {
  return SINGLE_CLASS.test(sel) ? `${sel}${sel}` : sel;
}

interface Bucket {
  media: string;
  rules: Rule[];
  colSpanRules: Rule[];
}

function pushBucket(buckets: Bucket[], media: string): Bucket {
  const last = buckets[buckets.length - 1];
  if (last && last.media === media) return last;
  const bucket: Bucket = { media, rules: [], colSpanRules: [] };
  buckets.push(bucket);
  return bucket;
}

/** Generate `@supports not (display: grid)` fallback rules before hand-written overrides. */
export function addGridFallbacks(root: Root): void {
  const buckets: Bucket[] = [];

  root.walkRules((rule) => {
    if (insideSupportsNotGrid(rule)) return;
    const media = mediaOf(rule);
    if (media === null) return;

    const sels = rule.selectors.filter(parsesInM56);
    if (!sels.length) return;

    let displayDecl: Declaration | null = null;
    let hasNonGridDisplay = false;
    let colsDecl: Declaration | null = null;
    let colSpanDecl: Declaration | null = null;
    let flowDecl: Declaration | null = null;
    let autoColsDecl: Declaration | null = null;
    let placeItemsDecl: Declaration | null = null;
    let placeContentDecl: Declaration | null = null;
    let placeSelfDecl: Declaration | null = null;
    let alignItemsDecl: Declaration | null = null;
    let alignContentDecl: Declaration | null = null;
    let justifyContentDecl: Declaration | null = null;
    let alignSelfDecl: Declaration | null = null;
    let justifyItemsDecl: Declaration | null = null;
    let justifySelfDecl: Declaration | null = null;

    rule.each((node) => {
      if (node.type !== 'decl') return;
      const prop = node.prop.toLowerCase();
      const val = node.value.trim().toLowerCase();
      if (prop === 'display') {
        if (val === 'grid' || val === 'inline-grid') {
          displayDecl = node;
          hasNonGridDisplay = false;
        } else {
          displayDecl = null;
          hasNonGridDisplay = true;
        }
      } else if (prop === 'grid-template-columns') colsDecl = node;
      else if (prop === 'grid-column') colSpanDecl = node;
      else if (prop === 'grid-auto-flow') flowDecl = node;
      else if (prop === 'grid-auto-columns') autoColsDecl = node;
      else if (prop === 'place-items') placeItemsDecl = node;
      else if (prop === 'place-content') placeContentDecl = node;
      else if (prop === 'place-self') placeSelfDecl = node;
      else if (prop === 'align-items') alignItemsDecl = node;
      else if (prop === 'align-content') alignContentDecl = node;
      else if (prop === 'justify-content') justifyContentDecl = node;
      else if (prop === 'align-self') alignSelfDecl = node;
      else if (prop === 'justify-items') justifyItemsDecl = node;
      else if (prop === 'justify-self') justifySelfDecl = node;
    });

    // Skip rules with an explicit non-grid display (e.g. `display: flex; align-content: center;
    // justify-content: center;`) so they never receive grid container or child fallbacks.
    if (hasNonGridDisplay) return;

    // LightningCSS expands Tailwind's place-* shorthands into align-*/justify-* longhand pairs
    // before lowerStylesheet runs, so recognise both shorthand and expanded forms.
    const dispVal = displayDecl ? (displayDecl as Declaration).value.trim().toLowerCase() : '';
    const aiVal = alignItemsDecl ? (alignItemsDecl as Declaration).value.trim().toLowerCase() : '';
    const jiVal = justifyItemsDecl ? (justifyItemsDecl as Declaration).value.trim().toLowerCase() : '';
    const acVal = alignContentDecl ? (alignContentDecl as Declaration).value.trim().toLowerCase() : '';
    const jcVal = justifyContentDecl ? (justifyContentDecl as Declaration).value.trim().toLowerCase() : '';
    const asVal = alignSelfDecl ? (alignSelfDecl as Declaration).value.trim().toLowerCase() : '';
    const jsVal = justifySelfDecl ? (justifySelfDecl as Declaration).value.trim().toLowerCase() : '';

    const piVal =
      (placeItemsDecl ? (placeItemsDecl as Declaration).value.trim().toLowerCase() : '') ||
      (aiVal && jiVal && aiVal === jiVal ? aiVal : '');
    const pcVal =
      (placeContentDecl ? (placeContentDecl as Declaration).value.trim().toLowerCase() : '') ||
      (acVal === 'center' && jcVal === 'center' ? 'center' : '');
    const psVal =
      (placeSelfDecl ? (placeSelfDecl as Declaration).value.trim().toLowerCase() : '') ||
      (asVal && jsVal && asVal === jsVal ? asVal : '');

    if (
      !displayDecl &&
      !colsDecl &&
      !colSpanDecl &&
      !flowDecl &&
      !autoColsDecl &&
      !piVal &&
      !pcVal &&
      !psVal &&
      !justifyItemsDecl &&
      !justifySelfDecl &&
      asVal !== 'start' &&
      asVal !== 'end'
    ) {
      return;
    }

    const bucket = pushBucket(buckets, media);

    // Combined centered grid container (e.g. `#splash { display: grid; place-items: center; }`):
    // center children directly without forcing `> * { width: 100% }`, only when no track/flow/span
    // declarations are also present on the same rule.
    if (
      displayDecl &&
      (piVal === 'center' || pcVal === 'center') &&
      !colsDecl &&
      !flowDecl &&
      !autoColsDecl &&
      !colSpanDecl
    ) {
      const imp = (displayDecl as Declaration).important;
      bucket.rules.push(
        makeRule(sels, [
          ['display', dispVal === 'inline-grid' ? 'inline-flex' : 'flex', imp],
          ['flex-direction', 'row'],
          ['flex-wrap', 'wrap'],
          ['align-items', 'center'],
          ['justify-content', 'center'],
        ])
      );
      return;
    }

    if (displayDecl) {
      const imp = (displayDecl as Declaration).important;
      if (dispVal === 'grid') {
        bucket.rules.push(
          makeRule(sels, [
            ['display', 'flex', imp],
            ['flex-direction', 'row'],
            ['flex-wrap', 'wrap'],
            ['align-items', 'stretch'],
          ]),
          makeRule(
            sels.map((s) => `${s} > *`),
            [
              ['flex', '0 0 100%'],
              ['width', '100%'],
              ['min-width', '0'],
              ['box-sizing', 'border-box'],
              ['margin-bottom', 'var(--legacy-row-gap, 0px)'],
            ]
          )
        );
      } else {
        bucket.rules.push(
          makeRule(sels, [
            ['display', 'inline-flex', imp],
            ['flex-direction', 'row'],
            ['flex-wrap', 'wrap'],
          ])
        );
      }
    }

    if (colsDecl) {
      const rawCols = (colsDecl as Declaration).value.trim();
      const repeatMatch = REPEAT_COLS_RE.exec(rawCols);
      if (repeatMatch) {
        const n = Number(repeatMatch[1]);
        if (n === 1) {
          bucket.rules.push(
            makeRule(
              sels.map((s) => `${doubleClass(s)} > *`),
              [
                ['flex', '0 0 100%'],
                ['width', '100%'],
                ['min-width', '0'],
                ['box-sizing', 'border-box'],
                ['margin-right', '0'],
                ['margin-bottom', 'var(--legacy-row-gap, 0px)'],
              ]
            )
          );
        } else if (n >= 2) {
          const gapTerm =
            n === 2 ? 'var(--legacy-column-gap, 0px)' : `${n - 1} * var(--legacy-column-gap, 0px)`;
          const colWidth = `calc((100% - ${gapTerm} - 0.5px) / ${n})`;
          // Same (0,2,0) specificity as :nth-child(Nn) so responsive breakpoints
          // (e.g. md:grid-cols-4) cleanly reset an earlier grid-cols-2 > :nth-child(2n).
          bucket.rules.push(
            makeRule(
              sels.map((s) => `${doubleClass(s)} > *`),
              [
                ['flex', `0 0 ${colWidth}`],
                ['width', colWidth],
                ['min-width', '0'],
                ['box-sizing', 'border-box'],
                ['margin-right', 'var(--legacy-column-gap, 0px)'],
                ['margin-bottom', 'var(--legacy-row-gap, 0px)'],
              ]
            ),
            makeRule(
              sels.map((s) => `${s} > :nth-child(${n}n)`),
              [['margin-right', '0']]
            )
          );
        }
      } else if (SINGLE_MINMAX_RE.test(rawCols)) {
        bucket.rules.push(
          makeRule(sels, [
            ['flex-direction', 'column'],
            ['flex-wrap', 'nowrap'],
          ]),
          makeRule(
            sels.map((s) => `${doubleClass(s)} > *`),
            [
              ['flex', '0 0 auto'],
              ['width', '100%'],
              ['min-width', '0'],
              ['box-sizing', 'border-box'],
              ['margin-right', '0'],
              ['margin-bottom', '0'],
            ]
          ),
          makeRule(
            sels.map((s) => `${s} > * + *`),
            [['margin-top', 'var(--legacy-row-gap, 0px)']]
          )
        );
      }
    }

    if (colSpanDecl) {
      const rawSpan = (colSpanDecl as Declaration).value.trim();
      const spanMatch = COL_SPAN_RE.exec(rawSpan);
      const isMultiSpan = (spanMatch && Number(spanMatch[1]) >= 2) || COL_FULL_RE.test(rawSpan);
      if (isMultiSpan) {
        bucket.colSpanRules.push(
          makeRule(
            sels.map((s) => (SINGLE_CLASS.test(s) ? `[class*="grid"] > ${s}` : s)),
            [
              ['flex', '0 0 100%'],
              ['width', '100%'],
              ['margin-right', '0'],
            ]
          )
        );
      }
    }

    if (flowDecl) {
      const flowVal = (flowDecl as Declaration).value.trim().toLowerCase();
      if (/^column(?:\s+dense)?$/.test(flowVal)) {
        bucket.rules.push(
          makeRule(sels, [
            ['flex-direction', 'row'],
            ['flex-wrap', 'nowrap'],
          ])
        );
      }
    }

    if (autoColsDecl && AUTO_COLS_FR_RE.test((autoColsDecl as Declaration).value.trim())) {
      bucket.rules.push(
        makeRule(
          sels.map((s) => `${doubleClass(s)} > *`),
          [
            ['flex', '1 1 0%'],
            ['width', 'auto'],
            ['min-width', '0'],
            ['box-sizing', 'border-box'],
            ['margin-right', 'var(--legacy-column-gap, 0px)'],
            ['margin-bottom', '0'],
          ]
        ),
        makeRule(
          sels.map((s) => `${s} > :last-child`),
          [['margin-right', '0']]
        )
      );
    }

    let handledPlaceItems = false;
    if (piVal) {
      if (piVal === 'center') {
        handledPlaceItems = true;
        bucket.rules.push(
          makeRule(sels, [
            ['align-items', 'center'],
            ['justify-content', 'center'],
          ])
        );
        if (!colsDecl && !autoColsDecl) {
          bucket.rules.push(
            makeRule(
              sels.map((s) =>
                !displayDecl && SINGLE_CLASS.test(s)
                  ? `.grid:not([class*="grid-cols-"])${s} > *`
                  : `${s} > *`
              ),
              [
                ['flex', '0 1 auto'],
                ['width', 'auto'],
                ['margin-bottom', '0'],
              ]
            )
          );
        }
      } else if (piVal === 'start') {
        handledPlaceItems = true;
        bucket.rules.push(
          makeRule(sels, [
            ['align-items', 'flex-start'],
            ['justify-content', 'flex-start'],
          ])
        );
      } else if (piVal === 'end') {
        handledPlaceItems = true;
        bucket.rules.push(
          makeRule(sels, [
            ['align-items', 'flex-end'],
            ['justify-content', 'flex-end'],
          ])
        );
      } else if (piVal === 'baseline') {
        handledPlaceItems = true;
        bucket.rules.push(makeRule(sels, [['align-items', 'baseline']]));
      } else if (piVal === 'stretch' || piVal === 'stretch stretch') {
        handledPlaceItems = true;
        bucket.rules.push(makeRule(sels, [['align-items', 'stretch']]));
      }
    }

    if (pcVal === 'center') {
      bucket.rules.push(
        makeRule(sels, [
          ['align-items', 'center'],
          ['justify-content', 'center'],
          ['align-content', 'center'],
        ])
      );
      if (!colsDecl && !autoColsDecl) {
        bucket.rules.push(
          makeRule(
            sels.map((s) =>
              !displayDecl && SINGLE_CLASS.test(s)
                ? `.grid:not([class*="grid-cols-"])${s} > *`
                : `${s} > *`
            ),
            [
              ['flex', '0 1 auto'],
              ['width', 'auto'],
              ['margin-bottom', '0'],
            ]
          )
        );
      }
    }

    let handledPlaceSelf = false;
    if (psVal) {
      if (psVal === 'center') {
        handledPlaceSelf = true;
        bucket.rules.push(
          makeRule(sels, [
            ['align-self', 'center'],
            ['margin-left', 'auto'],
            ['margin-right', 'auto'],
          ])
        );
      } else if (psVal === 'start') {
        handledPlaceSelf = true;
        bucket.rules.push(
          makeRule(sels, [
            ['align-self', 'flex-start'],
            ['margin-left', '0'],
            ['margin-right', '0'],
          ])
        );
      } else if (psVal === 'end') {
        handledPlaceSelf = true;
        bucket.rules.push(
          makeRule(sels, [
            ['align-self', 'flex-end'],
            ['margin-left', 'auto'],
            ['margin-right', '0'],
          ])
        );
      }
    } else if (asVal === 'start' || asVal === 'end') {
      bucket.rules.push(makeRule(sels, [['align-self', asVal === 'start' ? 'flex-start' : 'flex-end']]));
    }

    if (justifyItemsDecl && !handledPlaceItems) {
      if (jiVal === 'start') bucket.rules.push(makeRule(sels, [['justify-content', 'flex-start']]));
      else if (jiVal === 'end') bucket.rules.push(makeRule(sels, [['justify-content', 'flex-end']]));
      else if (jiVal === 'center') bucket.rules.push(makeRule(sels, [['justify-content', 'center']]));
    }

    if (justifySelfDecl && !handledPlaceSelf) {
      if (jsVal === 'start') bucket.rules.push(makeRule(sels, [['margin-right', 'auto']]));
      else if (jsVal === 'end') bucket.rules.push(makeRule(sels, [['margin-left', 'auto']]));
      else if (jsVal === 'center') {
        bucket.rules.push(
          makeRule(sels, [
            ['margin-left', 'auto'],
            ['margin-right', 'auto'],
          ])
        );
      }
    }
  });

  const nodes: ChildNode[] = [];
  for (const bucket of buckets) {
    if (!bucket.rules.length) continue;
    if (!bucket.media) {
      nodes.push(...bucket.rules);
    } else {
      const mediaBlock = postcss.atRule({ name: 'media', params: bucket.media });
      mediaBlock.append(...bucket.rules);
      nodes.push(mediaBlock);
    }
  }
  // Emit col-span-* rules after all base and responsive grid-cols-* buckets so base
  // col-span-full / col-span-2 is not overwritten by equal-specificity responsive .md:grid-cols-4.
  for (const bucket of buckets) {
    if (!bucket.media && bucket.colSpanRules.length) {
      nodes.push(...bucket.colSpanRules);
    }
  }
  for (const bucket of buckets) {
    if (bucket.media && bucket.colSpanRules.length) {
      const mediaBlock = postcss.atRule({ name: 'media', params: bucket.media });
      mediaBlock.append(...bucket.colSpanRules);
      nodes.push(mediaBlock);
    }
  }
  if (!nodes.length) return;

  // Reset inherited --legacy-*-gap on children of gapless grids nested inside a .gap-* ancestor.
  const gaplessGridReset = makeRule(
    ['.grid:not([class*="gap-"]) > *', '.inline-grid:not([class*="gap-"]) > *'],
    [
      ['--legacy-row-gap', '0px'],
      ['--legacy-column-gap', '0px'],
    ]
  );

  const supportsBlock = postcss.atRule({ name: 'supports', params: SUPPORTS_NOT_GRID });
  supportsBlock.append(gaplessGridReset, ...nodes);

  // Insert BEFORE the first pre-existing `@supports not (display: grid)` block so
  // hand-written overrides in legacy/css/legacy.css come AFTER generated utilities.
  let firstHandWritten: ChildNode | undefined;
  root.each((node) => {
    if (isSupportsNotGrid(node)) {
      firstHandWritten = node;
      return false;
    }
    if (node.type === 'atrule') {
      let hasNested = false;
      (node as AtRule).walkAtRules('supports', (nested) => {
        if (SUPPORTS_NOT_GRID_RE.test(nested.params)) {
          hasNested = true;
          return false;
        }
      });
      if (hasNested) {
        firstHandWritten = node;
        return false;
      }
    }
  });

  if (firstHandWritten) firstHandWritten.before(supportsBlock);
  else root.append(supportsBlock);
}
