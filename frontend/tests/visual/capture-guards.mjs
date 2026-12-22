/**
 * Pure capture acceptance guards shared by the Batch 2 harness and its
 * negative-control test. A frame only passes when it is the expected page,
 * the expected fixture values are visible, content is settled and readable,
 * required fonts are actually used, and nothing is clipped or overflowing.
 */
export function evaluateFrame(input) {
  const defects = [];
  const bodyText = input.bodyText ?? "";
  const regionText = input.regionText ?? "";
  const visibleHeadings = input.visibleHeadings ?? [];

  if (!visibleHeadings.some((heading) => typeof heading === "string" && heading.includes(input.expectedHeading))) {
    defects.push(`heading "${input.expectedHeading}" not visible (visible: ${JSON.stringify(visibleHeadings)})`);
  }
  for (const error of input.pageErrors ?? []) defects.push(`page error: ${error}`);
  for (const phrase of [
    "This page could not be displayed",
    "Application error",
    "Access denied",
    "You don't have access",
    "Something went wrong",
  ]) {
    if (bodyText.includes(phrase)) defects.push(`unexpected state: ${phrase}`);
  }
  if (regionText.trim().length < (input.minimumRegionLength ?? 200)) defects.push("blank or incomplete page content");
  if (input.settled === false) defects.push("page is not settled (loading state visible)");
  if ((input.overflow ?? 0) !== 0) defects.push(`document overflows by ${input.overflow}px`);
  if ((input.overflowingNodes ?? []).length) defects.push(`overflowing nodes: ${input.overflowingNodes.slice(0, 4).join(", ")}`);
  if ((input.clippedNodes ?? []).length) defects.push(`clipped text/nodes: ${input.clippedNodes.slice(0, 4).join(", ")}`);
  for (const missing of input.missingFonts ?? []) defects.push(`required font unavailable/not used: ${missing}`);
  for (const expected of input.expectedTexts ?? []) {
    if (!bodyText.includes(expected)) defects.push(`expected fixture value missing: ${expected}`);
  }
  for (const forbidden of input.forbiddenTexts ?? []) {
    if (bodyText.includes(forbidden)) defects.push(`forbidden/conflicting value present: ${forbidden}`);
  }
  return defects;
}
