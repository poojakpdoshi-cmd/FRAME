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

/**
 * Estimated body-text size, in output pixels, of an interface capture `srcW`×`srcH` shown `shownW` px wide.
 * `cropW`: the fraction of the capture's width that is shown. The kind of screen (phone or desktop) and its pixel
 * density are read from the whole capture: a phone capture cropped to a wide strip is still a phone layout at 2×.
 */
export function uiTextPx(srcW: number, srcH: number, shownW: number, cropW = 1, page?: number): number {
  // `page`: the CSS width the capture was laid out at, when known (else guessed from its pixels).
  const phoneUi = page ? page < 600 : srcH > srcW * 1.3;
  const logicalW = page ?? (phoneUi ? (srcW >= 1000 ? srcW / 3 : srcW >= 700 ? srcW / 2 : srcW) : srcW >= 2400 ? srcW / 2 : srcW);
  const bodyLogical = phoneUi ? 17 : 14;
  return (bodyLogical * shownW) / Math.max(1, logicalW * Math.min(1, Math.max(0.01, cropW)));
}

/** The fraction of the shown width (`cropW` of the capture) that can be shown across `shownW` px with body text at `pt` on the phone. */
export function readableCropWidth(srcW: number, srcH: number, shownW: number, OW: number, OH: number, pt: number = PHONE_PT.comfortable, cropW = 1, page?: number): number {
  const now = phonePt(uiTextPx(srcW, srcH, shownW, cropW, page), OW, OH);
  return Math.max(0.05, Math.min(1, now / pt));
}
