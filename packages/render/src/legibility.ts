/**
 * Phone-scale legibility: how big text in the output frame is on the screen the edit is most often watched on.
 *
 * Pixel thresholds hid the real question. A 26 px label "passes" at 1080 wide, yet on a phone it is 9.4 pt, below
 * the 11 pt floor platform guidelines set for readable text. Converting to points on the viewing device makes one
 * rule hold for every ratio and resolution.
 *
 * Model:
 * - A portrait or square frame fills the width of a ~390 pt phone.
 * - A landscape frame is watched across the phone's long side (~844 pt).
 * - Interface captures are judged by the size their body text reaches on screen: desktop UI body text is about
 *   14 logical px (2× captures above 2400 px wide); phone UI body text is about 17 pt at 1/3 (or 1/2) of the
 *   capture width.
 */

/** Points: below `floor` text cannot be read without pausing; below `comfortable` it strains at arm's length. */
export const PHONE_PT = { floor: 9, comfortable: 11 } as const;

/** Width in points of the phone screen a frame of this shape is shown across. */
export function viewWidthPt(OW: number, OH: number): number {
  return OW >= OH * 1.2 ? 844 : 390;
}

/** Size on the phone, in points, of `px` output pixels. */
export function phonePt(px: number, OW: number, OH: number): number {
  return Math.round(((px * viewWidthPt(OW, OH)) / OW) * 10) / 10;
}

/** Estimated body-text size, in output pixels, of an interface capture `srcW`×`srcH` shown `shownW` px wide. */
export function uiTextPx(srcW: number, srcH: number, shownW: number): number {
  const phoneUi = srcH > srcW * 1.3;
  const logicalW = phoneUi ? (srcW >= 1000 ? srcW / 3 : srcW >= 700 ? srcW / 2 : srcW) : srcW >= 2400 ? srcW / 2 : srcW;
  const bodyLogical = phoneUi ? 17 : 14;
  return (bodyLogical * shownW) / Math.max(1, logicalW);
}

/** The fraction of a desktop capture's width that can be shown across `shownW` px with body text at `pt` on the phone. */
export function readableCropWidth(srcW: number, srcH: number, shownW: number, OW: number, OH: number, pt: number = PHONE_PT.comfortable): number {
  const now = phonePt(uiTextPx(srcW, srcH, shownW), OW, OH);
  return Math.max(0.05, Math.min(1, now / pt));
}
