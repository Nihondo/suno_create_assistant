import type { ApplyResult, OtherOptionsCapture, OtherOptionsKey, OtherOptionsSnapshot, SavedStyle } from '../domain/models';
import { emptyOtherOptions } from '../domain/models';
import { calculateTagInsertion, normalizedInsertTag, savedStyleId } from '../domain/logic';
import type { Placement } from '../content/mount';
import {
  getAllClipRowLikeLabels,
  getAllClipRowShareLabels,
  getAllDestinationKeywords,
  getAllWorkspaceBreadcrumbLabels,
  getAllWorkspaceSearchAriaLabels,
  getAllExcludedStylesPlaceholders,
  getAllHostLocales,
  getAllOptionResetLabels,
  getAllSavedStyleDialogLabels,
  getAllSavedStyleTriggerLabels,
  getAllTitlePlaceholders,
  getHostLocale,
  getRowLabels,
  getSliderLabels,
  getUiMessages,
  isSavedStyleDateString,
  type SunoHostSliders,
  type SupportedLanguage,
} from '../locales';

const STYLE_WRAPPER = '[data-testid="create-form-styles-wrapper"]';

function visible<T extends Element>(elements: Iterable<T>): T | undefined {
  return [...elements].find((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });
}

function text(element: Element | undefined): string {
  return element?.textContent?.trim() ?? '';
}

function nativeSetValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

const WORKSPACE_LIST_LIMIT = 10;

function nextWorkspacePanelTask(): Promise<void> {
  // A background Chrome tab can throttle requestAnimationFrame to roughly
  // one frame per second. A short task yield lets Suno commit its click
  // update without making the switcher feel stalled in that situation.
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function workspaceListTrigger(): HTMLButtonElement | undefined {
  const labels = getAllWorkspaceBreadcrumbLabels();
  return visible([...document.querySelectorAll<HTMLButtonElement>('button')].filter((button) =>
    !button.closest('suno-create-assistant')
    && labels.includes(text(button)),
  ));
}

function workspaceListPanel(): HTMLElement | undefined {
  const labels = getAllWorkspaceSearchAriaLabels();
  const input = visible([...document.querySelectorAll<HTMLInputElement>('input')].filter((candidate) =>
    labels.includes(candidate.getAttribute('aria-label') ?? ''),
  ));
  if (!input) return undefined;

  // Suno's workspace side panel has no stable class or ARIA dialog role.
  // The search field is stable, so find the nearest ancestor that owns the
  // selectable workspace rows rather than relying on generated classes.
  for (let node: HTMLElement | null = input.parentElement; node; node = node.parentElement) {
    if (node.querySelectorAll('[role="button"][tabindex]').length >= 2) return node;
  }
}

function workspaceName(row: HTMLElement): string | undefined {
  // A workspace row renders its name as the first leaf text and its clip
  // count / last-used time as the next one. Taking the first leaf preserves
  // names containing digits without trying to parse localized metadata.
  const leaves = [...row.querySelectorAll<HTMLElement>('*')]
    .filter((element) => element.children.length === 0)
    .map((element) => text(element))
    .filter(Boolean);
  return leaves.at(0);
}

function workspaceRows(panel: HTMLElement): Array<{ name: string; row: HTMLElement }> {
  const createLabels = /^(?:新しい\s*workspaceを作成|create\s+new\s+workspace)$/i;
  const rows: Array<{ name: string; row: HTMLElement }> = [];
  for (const row of panel.querySelectorAll<HTMLElement>('[role="button"][tabindex]')) {
    if (!visible([row])) continue;
    const name = workspaceName(row);
    if (!name || createLabels.test(name)) continue;
    rows.push({ name, row });
  }
  return rows;
}

function isDisabled(element: HTMLElement): boolean {
  return (element as HTMLButtonElement).disabled === true || element.getAttribute('aria-disabled') === 'true';
}

function optionHeading(): HTMLElement | undefined {
  // The disclosure trigger is a `<div role="button" tabindex="0">` on the
  // live site, not a `<button>` - confirmed from production DOM. Match
  // both so a future markup change to a real button keeps working too.
  //
  // Each clip row in the workspace clip list has its own "その他のオプション"
  // / "More options" context-menu trigger button with the exact same
  // aria-label as the disclosure heading we want here. It must be excluded
  // - not just skipped by taking .at(0) - because DOM order between the
  // create form and the clip list is an implementation detail, not a
  // contract; relying on document order alone would silently break the
  // moment Suno reorders the page.
  return [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .filter((element) => {
      if (element.closest('[data-testid="clip-row"]')) return false;
      if (visible([element]) !== element) return false;
      const raw = text(element);
      const aria = element.getAttribute('aria-label') ?? '';
      return raw.includes('その他のオプション') || aria.includes('その他のオプション')
        || /(?:more|other)\s*options/i.test(raw) || /(?:more|other)\s*options/i.test(aria);
    })
    .at(0);
}

// Sliders were `<div role="slider">` until Suno's late-2026 redesign and are
// now Base UI's native `<input type="range" aria-label>` (confirmed on the
// live site, 2026-12-12). Match both.
const SLIDER_ELEMENTS = '[role="slider"], input[type="range"]';

const TITLE_SECTION_ATTRIBUTE = 'data-suno-assistant-title-section';

function sliderSelector(label: string): string {
  return `[role="slider"][aria-label="${label}"], input[type="range"][aria-label="${label}"]`;
}

// Ordered from most to least specific so a single relabeled control does not
// fail the whole lookup: prefer the ancestor that has both known sliders,
// fall back to any slider, then to any known settings row.
const PANEL_MATCHERS: Array<(node: HTMLElement) => boolean> = [
  (node) => {
    const weirdnessLabels = getSliderLabels('weirdness');
    const styleLabels = getSliderLabels('styleInfluence');
    const hasWeirdness = weirdnessLabels.some((l) => node.querySelector(sliderSelector(l)));
    const hasStyle = styleLabels.some((l) => node.querySelector(sliderSelector(l)));
    return hasWeirdness && hasStyle;
  },
  (node) => !!node.querySelector(SLIDER_ELEMENTS),
  (node) => !!rowFor(node, 'vocalGender') || !!rowFor(node, 'duration') || !!rowFor(node, 'maxMode'),
];

function optionPanelAndHeading(): { panel: HTMLElement; heading: HTMLElement } | undefined {
  const heading = optionHeading();
  if (!heading) return undefined;
  for (const matches of PANEL_MATCHERS) {
    let node: HTMLElement | null = heading.parentElement;
    for (let depth = 0; node && depth < 20; depth += 1, node = node.parentElement) {
      if (matches(node)) return { panel: node, heading };
    }
  }
}

function optionPanel(): HTMLElement | undefined {
  return optionPanelAndHeading()?.panel;
}

function optionControlsVisible(panel: HTMLElement | undefined): boolean {
  // Mirrors PANEL_MATCHERS' specificity levels, but requires the matched
  // controls to be visible (not merely present in a closed disclosure) so
  // callers can tell whether the accordion is actually open.
  if (!panel) return false;
  if (slider(panel, 'weirdness') && slider(panel, 'styleInfluence')) return true;
  if (visible(panel.querySelectorAll<HTMLElement>(SLIDER_ELEMENTS))) return true;
  return (['vocalGender', 'duration', 'maxMode'] as const).some((key) => {
    const row = rowFor(panel, key);
    return !!row && !!visible(row.querySelectorAll<HTMLButtonElement>('button'));
  });
}

const OPTION_OPEN_POLL_ATTEMPTS = 20;
const OPTION_OPEN_POLL_MS = 50;

/**
 * Opens a collapsed "More Options" disclosure and waits until its controls
 * are visible. `opened` tells the caller whether it must restore the
 * collapsed state with closeOptionControls() afterward.
 */
async function openOptionControls(): Promise<{ panel: HTMLElement | undefined; opened: boolean }> {
  let panel = optionPanel();
  const heading = optionHeading();
  if (optionControlsVisible(panel) || !heading || isDisabled(heading)) return { panel, opened: false };
  heading.click();
  for (let attempt = 0; attempt < OPTION_OPEN_POLL_ATTEMPTS && !optionControlsVisible(panel); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, OPTION_OPEN_POLL_MS));
    panel = optionPanel();
  }
  return { panel, opened: true };
}

// Re-queries the heading: Suno can replace the options subtree while fields
// are being applied, so the reference used to open it may be detached.
function closeOptionControls(): void {
  const heading = optionHeading();
  if (heading && isOptionExpanded(heading)) heading.click();
}

// Reads every option control from an already-open panel. Pure DOM reads, so
// it is also safe to run passively (see SunoAdapter.peekOtherOptions).
function readOptionControls(panel: HTMLElement): OtherOptionsCapture {
  const snapshot = emptyOtherOptions();
  const unreadable: OtherOptionsKey[] = [];
  const readField = (key: OtherOptionsKey, found: boolean, apply: () => void) => {
    if (found) apply();
    else unreadable.push(key);
  };

  const excludedInput = excludedStylesInput(panel);
  readField('excludedStyles', !!excludedInput, () => { snapshot.excludedStyles = excludedInput!.value; });

  const vocalRow = rowFor(panel, 'vocalGender');
  readField('vocalGender', !!vocalRow, () => {
    const maleButtons = getAllHostLocales().map((l) => l.rows.vocalGender.male);
    const femaleButtons = getAllHostLocales().map((l) => l.rows.vocalGender.female);
    const isMale = maleButtons.some((bText) => selected(rowChoice(panel, 'vocalGender', bText)));
    const isFemale = femaleButtons.some((bText) => selected(rowChoice(panel, 'vocalGender', bText)));
    if (isMale) snapshot.vocalGender = 'male';
    if (isFemale) snapshot.vocalGender = 'female';
  });

  const durationRow = rowFor(panel, 'duration');
  readField('duration', !!durationRow, () => {
    const customButtons = getAllHostLocales().map((l) => l.rows.duration.custom);
    // The redesigned row shows its seconds slider only in custom mode.
    const customSlider = durationSlider(panel);
    const isCustom = !!customSlider || customButtons.some((bText) => selected(rowChoice(panel, 'duration', bText)));
    snapshot.duration.mode = isCustom ? 'custom' : 'auto';
    const seconds = customSlider
      ? sliderValue(customSlider)
      : Number(durationRow!.querySelector<HTMLInputElement>('input[type="number"]')?.value || Number.NaN);
    if (Number.isFinite(seconds)) snapshot.duration.seconds = seconds;
  });

  const maxModeRow = rowFor(panel, 'maxMode');
  readField('maxMode', !!maxModeRow, () => {
    const onButtons = getAllHostLocales().map((l) => l.rows.maxMode.on);
    snapshot.maxMode = onButtons.some((bText) => selected(rowChoice(panel, 'maxMode', bText)));
  });

  const weirdnessSlider = slider(panel, 'weirdness');
  readField('weirdness', !!weirdnessSlider, () => { snapshot.weirdness = finiteOr(sliderValue(weirdnessSlider), snapshot.weirdness); });

  const styleInfluenceSlider = slider(panel, 'styleInfluence');
  readField('styleInfluence', !!styleInfluenceSlider, () => { snapshot.styleInfluence = finiteOr(sliderValue(styleInfluenceSlider), snapshot.styleInfluence); });

  const variationSlider = slider(panel, 'variation');
  readField('variation', !!variationSlider, () => { snapshot.variation = finiteOr(sliderValue(variationSlider), snapshot.variation); });

  // Only present once an audio reference (upload/remix) is attached, so
  // this legitimately falls into `unreadable` the rest of the time.
  const audioInfluenceSlider = slider(panel, 'audioInfluence');
  readField('audioInfluence', !!audioInfluenceSlider, () => { snapshot.audioInfluence = finiteOr(sliderValue(audioInfluenceSlider), snapshot.audioInfluence); });

  const personalizationRow = rowFor(panel, 'personalization');
  readField('personalization', !!personalizationRow, () => {
    const onButtons = getAllHostLocales().map((l) => l.rows.personalization.on);
    const myTasteButtons = getAllHostLocales().map((l) => l.rows.personalization.myTaste);
    snapshot.personalization.enabled = onButtons.some((bText) => selected(rowChoice(panel, 'personalization', bText)));
    let tasteName: string | undefined;
    for (const bText of myTasteButtons) {
      const btn = rowChoice(panel, 'personalization', bText);
      if (btn && text(btn)) {
        tasteName = text(btn);
        break;
      }
    }
    snapshot.personalization.tasteName = tasteName;
  });
  return { snapshot, unreadable };
}

function excludedStylesInput(panel: HTMLElement): HTMLInputElement | undefined {
  for (const ph of getAllExcludedStylesPlaceholders()) {
    const named = visible(panel.querySelectorAll<HTMLInputElement>(`input[placeholder="${ph}"]`));
    if (named) return named;
  }
  return visible([...panel.querySelectorAll<HTMLInputElement>('input')].filter((input) => !input.type || input.type === 'text'));
}

function savedStylesDialog(includeHidden = false): HTMLElement | undefined {
  const dialogLabels = getAllSavedStyleDialogLabels();
  const matchesLabel = (value: string) => dialogLabels.some((label) => value.includes(label) || new RegExp(label, 'i').test(value));
  const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .filter((dialog) => {
      // Suno's second saved-styles dialog is named via aria-labelledby.
      const labelledBy = dialog.getAttribute('aria-labelledby');
      const labelText = labelledBy ? text(document.getElementById(labelledBy) ?? undefined) : '';
      return matchesLabel(dialog.getAttribute('aria-label') ?? '') || (labelText !== '' && matchesLabel(labelText));
    });
  return includeHidden ? dialogs[0] : visible(dialogs);
}

const SAVED_STYLES_ATTEMPTS = 3;
const SAVED_STYLES_RETRY_DELAY_MS = 250;
const SAVED_STYLES_POLL_MS = 50;
const SAVED_STYLES_OPEN_TIMEOUT_MS = 1000;
const SAVED_STYLES_TIMEOUT_MS = 3000;
const SAVED_STYLES_STABLE_POLLS = 3;
// Row buttons only: "削除: <name>" (per-row delete) and the dialog's own
// close button are actions, not saved styles.
const SAVED_STYLE_ACTION_LABEL = /^(?:削除|名前を変更|グリッド表示|閉じる|delete|rename|grid\s*view|close)(?:\s*[:：].*)?$/i;

function savedStylesTrigger(): HTMLButtonElement | undefined {
  // Suno renders two buttons with this same aria-label: the real Base UI
  // dialog trigger (aria-haspopup="dialog", data-base-ui-click-trigger) and a
  // look-alike chip inside the scrolling style-tag strip. The chip opens a
  // *different* dialog that has no aria-label at all, so which one got picked
  // (DOM order / visibility) made the failure intermittent. Prefer the real
  // trigger and only fall back to the look-alike when it is absent.
  const triggerLabels = getAllSavedStyleTriggerLabels();
  const candidates = [...document.querySelectorAll<HTMLButtonElement>('button')].filter((button) => {
    const aria = button.getAttribute('aria-label') ?? '';
    return triggerLabels.some((label) => aria.includes(label));
  });
  const isRealTrigger = (button: HTMLButtonElement) => button.getAttribute('aria-haspopup') === 'dialog'
    || button.hasAttribute('data-base-ui-click-trigger');
  return visible(candidates.filter(isRealTrigger)) ?? visible(candidates);
}

function newDialogSince(before: Set<HTMLElement>): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
    .filter((dialog) => !before.has(dialog))
    .at(-1);
}

function savedStyleRowButtons(dialog: HTMLElement): HTMLButtonElement[] {
  return [...dialog.querySelectorAll<HTMLButtonElement>('button[aria-label]')].filter((button) => {
    const label = (button.getAttribute('aria-label') ?? '').trim();
    return label && !SAVED_STYLE_ACTION_LABEL.test(label);
  });
}

function readSavedStyles(dialog: HTMLElement): SavedStyle[] {
  return savedStyleRowButtons(dialog).map((button, index) => {
    const row = button.parentElement;
    const name = button.getAttribute('aria-label') ?? '';
    const prompt = row ? savedStylePrompt(row, name) : '';
    return { id: savedStyleId(name, prompt, index), name, prompt };
  }).filter((style) => style.prompt.length > 0);
}

// The dialog element can exist before Suno has rendered (or finished loading)
// its list, so "dialog found" is not "rows ready". Wait until the readable
// rows are non-empty and their count has stopped changing. If the deadline
// passes, return what is there so a genuinely empty list still resolves.
async function waitForSavedStyleRows(
  findDialog: () => HTMLElement | undefined,
): Promise<{ dialog: HTMLElement | undefined }> {
  const startedAt = Date.now();
  const deadline = startedAt + SAVED_STYLES_TIMEOUT_MS;
  let lastCount = -1;
  let stablePolls = 0;
  let dialog: HTMLElement | undefined;
  while (Date.now() < deadline) {
    dialog = findDialog();
    // No dialog at all means the trigger click was likely swallowed; give up
    // early so the caller can retry rather than burning the full row timeout.
    if (!dialog && Date.now() - startedAt >= SAVED_STYLES_OPEN_TIMEOUT_MS) return { dialog };
    const count = dialog ? readSavedStyles(dialog).length : 0;
    stablePolls = count > 0 && count === lastCount ? stablePolls + 1 : 0;
    lastCount = count;
    if (stablePolls >= SAVED_STYLES_STABLE_POLLS - 1) return { dialog };
    await new Promise((resolve) => setTimeout(resolve, SAVED_STYLES_POLL_MS));
  }
  return { dialog: findDialog() ?? dialog };
}

// Close via the trigger looked up fresh (the original may have been detached
// by a Suno re-render), and fall back to Escape if the dialog is still open.
async function closeSavedStylesDialog(
  originalTrigger: HTMLButtonElement,
  findDialog: () => HTMLElement | undefined,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!findDialog()) return;
    if (attempt === 0) {
      (originalTrigger.isConnected ? originalTrigger : savedStylesTrigger())?.click();
    } else {
      const target = findDialog() ?? document.body;
      for (const type of ['keydown', 'keyup'] as const) {
        target.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function savedStylePrompt(row: HTMLElement, name: string): string {
  // A saved-style row has nested spans for its name, prompt, and save date.
  // Reading textContent from a parent span merges those fields, so use only
  // leaf spans and remove the separately exposed accessible name and date.
  const candidates = [...row.querySelectorAll<HTMLElement>('span')]
    .filter((span) => span.children.length === 0)
    .map((span) => text(span))
    .filter((value) => value.length > 0 && value !== name && !isSavedStyleDate(value));
  return candidates.sort((a, b) => b.length - a.length)[0] ?? '';
}

function isSavedStyleDate(value: string): boolean {
  return isSavedStyleDateString(value);
}

function rowFor(panel: HTMLElement, target: 'vocalGender' | 'duration' | 'maxMode' | 'personalization' | string): HTMLElement | undefined {
  const candidates = [...panel.querySelectorAll<HTMLElement>('div')];
  const labels = (target === 'vocalGender' || target === 'duration' || target === 'maxMode' || target === 'personalization')
    ? getRowLabels(target)
    : [target];

  return candidates.find((candidate) => {
    const compact = text(candidate).replaceAll(/\s+/g, '');
    return labels.some((label) => compact.startsWith(label.replaceAll(/\s+/g, ''))) && candidate.querySelector('button');
  });
}

// A row option is either a toggle button (vocal gender, and every row before
// Suno's late-2026 redesign) or a native radio input inside a
// `<fieldset aria-labelledby>` (duration, Max Mode, personalization since that
// redesign; confirmed on the live site, 2026-12-12).
type OptionChoice = HTMLButtonElement | HTMLInputElement;

function selected(button: OptionChoice | undefined): boolean {
  if (!button) return false;
  if (button instanceof HTMLInputElement) return button.checked;
  // Confirmed from production DOM: the toggle buttons carry
  // data-selected="true"/"false" directly. Prefer that stable attribute
  // over the button's class list, whose "selected" variant name has
  // already changed at least once (hxc-btn-variant-standard is stale).
  const dataSelected = button.getAttribute('data-selected');
  if (dataSelected !== null) return dataSelected === 'true';
  return button.className.includes('hxc-btn-variant-standard');
}

function rowChoice(panel: HTMLElement, rowTarget: 'vocalGender' | 'duration' | 'maxMode' | 'personalization' | string, buttonText: string): OptionChoice | undefined {
  const row = rowFor(panel, rowTarget);
  if (!row) return undefined;
  const button = visible([...row.querySelectorAll<HTMLButtonElement>('button')].filter((candidate) => text(candidate) === buttonText));
  if (button) return button;
  // A radio is visually hidden (1px box), so its label decides visibility.
  // Its `value` (on/off/custom/auto) is language-independent; the label text
  // matches the localized row labels like the button path does.
  return [...row.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((radio) => {
    const label = radio.closest('label') ?? undefined;
    const matches = text(label) === buttonText || radio.value.toLowerCase() === buttonText.toLowerCase();
    return matches && !!visible([label ?? radio]);
  });
}

function clickIfNeeded(button: OptionChoice | undefined, needed: boolean): boolean {
  if (!button || !needed || button.disabled) return !!button && !needed;
  button.click();
  return true;
}

function slider(panel: HTMLElement, target: keyof SunoHostSliders | string): HTMLElement | undefined {
  const labels = (target === 'weirdness' || target === 'styleInfluence' || target === 'variation' || target === 'audioInfluence')
    ? getSliderLabels(target)
    : [target];

  for (const label of labels) {
    const match = visible(panel.querySelectorAll<HTMLElement>(sliderSelector(label)));
    if (match) return match;
  }
  return undefined;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function sliderValue(element: HTMLElement | undefined): number {
  if (!element) return Number.NaN;
  const aria = element.getAttribute('aria-valuenow');
  if (aria !== null) return Number(aria);
  return element instanceof HTMLInputElement ? Number(element.value) : Number.NaN;
}

// A native range input silently snaps an off-step or out-of-range value, so
// the target must be snapped the same way first - otherwise the read-back
// never matches and setSlider() would step back and forth until its guard.
function snapToSliderRange(element: HTMLElement, value: number): number {
  if (!(element instanceof HTMLInputElement) || element.type !== 'range') return value;
  const min = Number(element.min || 0);
  const max = Number(element.max || 100);
  const step = Number(element.step || 1);
  const clamped = Math.min(max, Math.max(min, value));
  if (!(step > 0)) return clamped;
  return Math.min(max, min + Math.round((clamped - min) / step) * step);
}

/** The custom-duration slider (redesigned UI; labelled like its row). */
function durationSlider(panel: HTMLElement): HTMLElement | undefined {
  for (const label of getRowLabels('duration')) {
    const match = slider(panel, label);
    if (match) return match;
  }
  return undefined;
}

// In custom mode the redesigned duration row replaces its Custom/Auto radios
// with the slider plus a "Reset to auto: Duration" button in the label line.
// That button's aria-label is localized, so find it structurally: the row's
// only button that is not the "more information" (aria-haspopup) trigger.
function durationResetButton(panel: HTMLElement): HTMLButtonElement | undefined {
  const row = rowFor(panel, 'duration');
  return visible([...row?.querySelectorAll<HTMLButtonElement>('button') ?? []].filter((button) => !button.hasAttribute('aria-haspopup')));
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

// An EARLIER attempt at the double-click-to-edit "NN%" readout (dblclick it,
// type into the revealed <input type="text">, but commit only by moving
// focus/reading the attribute back - never a real Enter keypress) was tried
// and reverted: confirmed on the live site, that path only set a transient
// DOM attribute, not Suno's real underlying state, and silently reverted the
// moment anything else re-rendered the panel. That is why arrow-key
// stepping became the only mechanism used, despite being slow.
//
// Retried later, deliberately committing with a real Enter keypress this
// time (see trySliderFastCommit below): confirmed manually on the live site
// (double-click 奇抜さ's "NN%" readout, type a new value, press Enter, then
// click an unrelated toggle and wait ~1-2s) that the committed value
// *does* survive a subsequent unrelated field's mutation. The missing
// Enter commit in the original attempt is believed to be exactly what made
// the difference. trySliderFastCommit() is tried first; setSlider() falls
// back to the arrow-key loop below on any failure of that path (element not
// found/disabled, dblclick did not reveal an <input>, or the committed
// aria-valuenow does not match afterward), so a live-site surprise here
// degrades to the slower but previously-exhaustively-verified method rather
// than silently applying a wrong value.
//
// Confirmed on the live site: firing several ArrowRight keydowns
// back-to-back, with no yield in between, only moves the slider by ONE
// step in total - not one step per keydown. Waiting a frame between each
// keydown (so Suno's own state update/re-render actually completes) makes
// each one register individually. Re-querying the panel/slider fresh on
// every step, rather than reusing the reference from before the loop, also
// guards against Suno replacing the slider's DOM node between steps.
const SLIDER_STEP_GUARD = 200;

// Confirmed on the live site (docs/showmore.txt and manual inspection): the
// "NN%" readout - and, once revealed, the editable <input> - are always the
// slider's own nextElementSibling, not reachable by any stable class name
// (Suno's CSS classes are hashed per build). Re-fetching the panel/slider
// fresh before and after the dblclick, exactly like the arrow-key path
// below, guards the same way against Suno replacing the subtree mid-flight.
async function trySliderFastCommit(panel: HTMLElement, target: keyof SunoHostSliders | string, value: number): Promise<boolean> {
  const element = slider(panel, target);
  if (!element || element.getAttribute('aria-disabled') === 'true') return false;
  const readout = element.nextElementSibling;
  if (!(readout instanceof HTMLElement)) return false;

  readout.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  await settle();

  const freshPanel = optionPanel();
  const freshElement = freshPanel && slider(freshPanel, target);
  const revealed = freshElement?.nextElementSibling;
  if (!(revealed instanceof HTMLInputElement)) return false;

  nativeSetValue(revealed, String(value));
  const eventInit: KeyboardEventInit = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
  revealed.dispatchEvent(new KeyboardEvent('keydown', eventInit));
  revealed.dispatchEvent(new KeyboardEvent('keypress', eventInit));
  revealed.dispatchEvent(new KeyboardEvent('keyup', eventInit));
  await settle();

  const committedPanel = optionPanel();
  const committedElement = committedPanel && slider(committedPanel, target);
  return Number(committedElement?.getAttribute('aria-valuenow')) === value;
}

// Confirmed on the live site (2026-12-12): setting a redesigned slider's
// native range input through the value setter plus bubbling input/change
// commits Suno's real state - the value survives collapsing and re-expanding
// "More Options", and the heading starts listing the changed field.
async function tryRangeInputCommit(target: keyof SunoHostSliders | string, value: number): Promise<boolean> {
  const panel = optionPanel();
  const element = panel && slider(panel, target);
  if (!(element instanceof HTMLInputElement)) return false;
  nativeSetValue(element, String(value));
  await settle();
  const committedPanel = optionPanel();
  return sliderValue(committedPanel && slider(committedPanel, target)) === value;
}

function isSliderDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true' || (element instanceof HTMLInputElement && element.disabled);
}

async function setSlider(target: keyof SunoHostSliders | string, requested: number): Promise<boolean> {
  const startPanel = optionPanel();
  const startElement = startPanel && slider(startPanel, target);
  if (!startElement || isSliderDisabled(startElement)) return false;
  const value = snapToSliderRange(startElement, requested);
  if (sliderValue(startElement) === value) return true;

  if (await tryRangeInputCommit(target, value)) return true;
  if (startPanel && await trySliderFastCommit(startPanel, target, value)) return true;

  let moved = false;
  for (let guard = 0; guard < SLIDER_STEP_GUARD; guard += 1) {
    const panel = optionPanel();
    const element = panel && slider(panel, target);
    if (!element || isSliderDisabled(element)) return moved;
    const current = sliderValue(element);
    if (!Number.isFinite(current)) return moved;
    if (current === value) return true;
    element.focus();
    element.dispatchEvent(new KeyboardEvent('keydown', { key: value > current ? 'ArrowRight' : 'ArrowLeft', bubbles: true }));
    moved = true;
    await settle();
  }
  return moved;
}

// The title card's top-level block in the create form's flex column (the
// sibling of the "More Options" card), found structurally because Suno's
// classes are hashed. See installLayoutStyles() for why it is marked.
function titleSection(): HTMLElement | undefined {
  const input = titleInput();
  const heading = optionHeading();
  if (!input || !heading) return undefined;
  let column: HTMLElement | null = heading.parentElement;
  while (column && !column.contains(input)) column = column.parentElement;
  if (!column) return undefined;
  let section: HTMLElement = input;
  while (section.parentElement && section.parentElement !== column) section = section.parentElement;
  return section;
}

function titleInput(): HTMLInputElement | undefined {
  const placeholders = getAllTitlePlaceholders();
  const destKeywords = getAllDestinationKeywords();

  const candidates = [...document.querySelectorAll<HTMLInputElement>('input')]
    .filter((input) => {
      const ph = input.getAttribute('placeholder') ?? '';
      if (!placeholders.some((p) => ph.includes(p))) return false;
      let parent: HTMLElement | null = input.parentElement;
      for (let depth = 0; depth < 5 && parent; depth += 1, parent = parent.parentElement) {
        const parentText = text(parent);
        if (destKeywords.some((kw) => parentText.includes(kw))) return true;
      }
      return false;
    });
  return visible(candidates) ?? candidates.at(-1);
}


function audioPlayButton(): HTMLElement | undefined {
  const candidates = [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .filter((el) => {
      if (el.closest('suno-create-assistant, nav, aside, [role="navigation"]')) return false;
      const aria = (el.getAttribute('aria-label') ?? '').trim();
      const matchLabel = /^(?:オーディオを(?:再生|一時停止)|(?:Play|Pause)\s*audio)$/i.test(aria)
        || ((aria.includes('再生') || /play/i.test(aria) || aria.includes('一時停止') || /pause/i.test(aria))
          && (aria.includes('オーディオ') || /audio/i.test(aria)));
      if (matchLabel) return true;

      const img = el.querySelector('img[alt]');
      if (img) {
        const alt = (img.getAttribute('alt') ?? '').trim();
        if (/のカバーアート$/i.test(alt) || /cover\s*art$/i.test(alt)) return true;
      }
      return false;
    });
  return visible(candidates) ?? candidates[0];
}

function audioTitle(): string {
  const btn = audioPlayButton();
  if (!btn) return '';

  const sibling = btn.nextElementSibling as HTMLElement | null;
  if (sibling) {
    const children = [...sibling.children] as HTMLElement[];
    for (const child of children) {
      const childText = text(child);
      if (childText && !/^\d{1,2}:\d{2}/.test(childText)) {
        return childText;
      }
    }
    const candidate = [...sibling.querySelectorAll<HTMLElement>('div, span')]
      .find((el) => el.children.length === 0 && text(el).length > 0 && !/^\d{1,2}:\d{2}/.test(text(el)));
    if (candidate) {
      return text(candidate);
    }
  }

  const img = btn.querySelector('img[alt]') ?? btn.parentElement?.querySelector('img[alt]');
  if (img) {
    const alt = (img.getAttribute('alt') ?? '').trim();
    const cleaned = alt.replace(/\s*のカバーアート$/i, '').replace(/\s*cover\s*art$/i, '').trim();
    if (cleaned) return cleaned;
  }

  return '';
}

function optionHeaderResetButton(): HTMLElement | undefined {
  // Confirmed a real <button aria-label="すべてリセット"> on the live site;
  // also matching [role="button"] costs nothing and guards against Suno
  // moving it to the same custom-control pattern as the heading.
  const heading = optionHeading();
  if (!heading) return undefined;
  const resetLabels = getAllOptionResetLabels();
  for (let node: HTMLElement | null = heading.parentElement; node; node = node.parentElement) {
    const reset = visible([...node.querySelectorAll<HTMLElement>('button, [role="button"]')].filter((element) => {
      const label = (element.getAttribute('aria-label') ?? text(element)).trim();
      return resetLabels.some((rl) => label === rl || label.includes(rl));
    }));
    if (reset) return reset;
  }
}

function containsOptionBody(node: HTMLElement): boolean {
  return !!node.querySelector('[role="slider"]');
}

function leavesOptionCard(node: HTMLElement): boolean {
  const placeholders = getAllTitlePlaceholders();
  const selector = placeholders.map((ph) => `input[placeholder="${ph}"]`).join(', ') + `, ${STYLE_WRAPPER}`;
  return !!node.querySelector(selector);
}

function optionHeaderRow(): HTMLElement | undefined {
  // Suno replaces the accordion body (and can replace its outer sibling)
  // during reconciliation, so the insertion point must be the persistent
  // header row itself: heading plus, when present, its "すべてリセット"
  // action. Walk from the heading up to the widest ancestor that still
  // contains only the header row - stop one step before the body appears
  // (a slider row) or before we exit the option card entirely.
  const heading = optionHeading();
  if (!heading) return undefined;
  const resetButton = optionHeaderResetButton();
  let candidate: HTMLElement = heading;
  let node: HTMLElement | null = heading.parentElement;
  for (let depth = 0; node && depth < 10; depth += 1, node = node.parentElement) {
    if (containsOptionBody(node) || leavesOptionCard(node)) break;
    candidate = node;
    if (resetButton && node.contains(resetButton)) break;
  }
  return candidate;
}

function styleHeading(): HTMLElement | undefined {
  const optionRegex = /(?:その他のオプション|More\s*Options|Other\s*Options)/i;
  const savedStylesRegex = /(?:保存したスタイル|Saved\s*Styles?)/i;
  const excludeStylesRegex = /(?:スタイルを除外|Exclude\s*styles?)/i;

  return [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .filter((element) => {
      if (visible([element]) !== element) return false;
      const aria = element.getAttribute('aria-label') ?? '';
      const raw = text(element);
      if (optionRegex.test(raw) || optionRegex.test(aria)) return false;
      if (savedStylesRegex.test(raw) || savedStylesRegex.test(aria)) return false;
      if (excludeStylesRegex.test(raw) || excludeStylesRegex.test(aria)) return false;

      const innerTexts = [...element.querySelectorAll<HTMLElement>('div, span')]
        .filter((el) => el.children.length === 0)
        .map((el) => text(el));

      const firstLine = (raw.split('\n')[0] ?? '').trim().replaceAll(/\s+/g, '');
      const ariaClean = aria.trim().replaceAll(/\s+/g, '');

      return firstLine === 'スタイル' || /^Styles?$/i.test(firstLine)
        || ariaClean === 'スタイル' || /^Styles?$/i.test(ariaClean)
        || innerTexts.some((t) => t === 'スタイル' || /^Styles?$/i.test(t))
        || (firstLine.startsWith('スタイル') && !firstLine.includes('除外') && !firstLine.includes('保存'))
        || (firstLine.startsWith('Style') && !/Exclude|Saved/i.test(firstLine));
    })
    .at(0);
}

function containsStyleBody(node: HTMLElement): boolean {
  return !!node.querySelector(`${STYLE_WRAPPER}, textarea, #saved-styles`);
}

function leavesStyleCard(node: HTMLElement): boolean {
  const placeholders = getAllTitlePlaceholders();
  const selector = placeholders.map((ph) => `input[placeholder="${ph}"]`).join(', ') + ', #options, [role="slider"]';
  return !!node.querySelector(selector);
}

function styleHeaderRow(): HTMLElement | undefined {
  const heading = styleHeading();
  if (!heading) return undefined;
  let candidate: HTMLElement = heading;
  let node: HTMLElement | null = heading.parentElement;
  for (let depth = 0; node && depth < 10; depth += 1, node = node.parentElement) {
    if (containsStyleBody(node) || leavesStyleCard(node)) break;
    candidate = node;
  }
  return candidate;
}

function lyricsHeading(): HTMLElement | undefined {
  const optionRegex = /(?:その他のオプション|More\s*Options|Other\s*Options)/i;
  const savedStylesRegex = /(?:保存したスタイル|Saved\s*Styles?)/i;
  const styleRegex = /(?:スタイル|Styles?)/i;

  return [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .filter((element) => {
      if (visible([element]) !== element) return false;
      if (element.closest('suno-create-assistant, [role="dialog"], [role="listbox"]')) return false;
      const aria = element.getAttribute('aria-label') ?? '';
      const raw = text(element);
      if (optionRegex.test(raw) || optionRegex.test(aria)) return false;
      if (savedStylesRegex.test(raw) || savedStylesRegex.test(aria)) return false;
      if (styleRegex.test(raw) || styleRegex.test(aria)) return false;

      const innerTexts = [...element.querySelectorAll<HTMLElement>('div, span')]
        .filter((el) => el.children.length === 0)
        .map((el) => text(el));

      const firstLine = (raw.split('\n')[0] ?? '').trim().replaceAll(/\s+/g, '');
      const ariaClean = aria.trim().replaceAll(/\s+/g, '');

      return firstLine === '歌詞' || /^Lyrics?$/i.test(firstLine)
        || ariaClean === '歌詞' || /^Lyrics?$/i.test(ariaClean)
        || innerTexts.some((t) => t === '歌詞' || /^Lyrics?$/i.test(t))
        || (firstLine.startsWith('歌詞') && !firstLine.includes('除外') && !firstLine.includes('保存') && !firstLine.includes('作成'))
        || (firstLine.startsWith('Lyric') && !/Exclude|Saved|Create/i.test(firstLine));
    })
    .at(0);
}

function containsLyricsBody(node: HTMLElement): boolean {
  return !!node.querySelector('[data-lexical-editor="true"], .lyrics-editor-content, #lyrics-wrapper, textarea');
}

function leavesLyricsCard(node: HTMLElement): boolean {
  const placeholders = getAllTitlePlaceholders();
  const selector = placeholders.map((ph) => `input[placeholder="${ph}"]`).join(', ') + `, ${STYLE_WRAPPER}, #options, [role="slider"]`;
  return !!node.querySelector(selector);
}

function lyricsHeaderRow(): HTMLElement | undefined {
  const heading = lyricsHeading();
  if (!heading) return undefined;
  let candidate: HTMLElement = heading;
  let node: HTMLElement | null = heading.parentElement;
  for (let depth = 0; node && depth < 10; depth += 1, node = node.parentElement) {
    if (containsLyricsBody(node) || leavesLyricsCard(node)) break;
    candidate = node;
  }
  return candidate;
}

function isDisclosureExpanded(heading: HTMLElement, fallback?: () => boolean): boolean {
  const aria = heading.getAttribute('aria-expanded');
  if (aria !== null) return aria === 'true';
  const dataState = heading.getAttribute('data-state');
  if (dataState !== null) return dataState === 'open';
  const child = heading.querySelector('[aria-expanded]');
  if (child) return child.getAttribute('aria-expanded') === 'true';
  const parent = heading.closest('[aria-expanded]');
  if (parent) return parent.getAttribute('aria-expanded') === 'true';
  return fallback ? fallback() : false;
}

function isLyricsExpanded(heading: HTMLElement): boolean {
  return isDisclosureExpanded(heading, () => {
    const editors = [...document.querySelectorAll<HTMLElement>('[data-lexical-editor="true"], .lyrics-editor-content')];
    if (visible(editors) !== undefined) return true;
    const textareas = [...document.querySelectorAll<HTMLTextAreaElement>('textarea')].filter((el) => {
      return el.closest('#lyrics-wrapper') || el.getAttribute('placeholder')?.includes('歌詞') || /lyrics/i.test(el.getAttribute('placeholder') ?? '');
    });
    return visible(textareas) !== undefined;
  });
}

function isStyleExpanded(heading: HTMLElement): boolean {
  return isDisclosureExpanded(heading, () => {
    const list = [...document.querySelectorAll<HTMLTextAreaElement>(`${STYLE_WRAPPER} textarea`)];
    return visible(list) !== undefined;
  });
}

function isOptionExpanded(heading: HTMLElement): boolean {
  return isDisclosureExpanded(heading, () => optionControlsVisible(optionPanel()));
}

function findDeepestLastChild(node: Node): Node {
  let curr = node;
  while (curr.lastChild) {
    curr = curr.lastChild;
  }
  return curr;
}

function dispatchEnter(target: HTMLElement): boolean {
  let success = false;
  try {
    success = document.execCommand('insertParagraph');
  } catch {
    success = false;
  }
  if (!success) {
    const eventInit: KeyboardEventInit = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    };
    target.dispatchEvent(new KeyboardEvent('keydown', eventInit));
    target.dispatchEvent(new InputEvent('beforeinput', {
      inputType: 'insertParagraph',
      bubbles: true,
      cancelable: true,
    }));
    target.dispatchEvent(new KeyboardEvent('keyup', eventInit));
  }
  return success;
}

// Confirmed on the live site (docs/showmore.txt): the model selector is a
// `<button aria-expanded="…">` whose accessible text is just the model
// name, e.g. "v6". Nothing else with `aria-expanded` on the create form
// starts with "v" followed by a digit, so this narrow pattern is enough
// without needing a more specific (and more fragile) selector.
function modelSelectorButton(): HTMLElement | undefined {
  const candidates = [...document.querySelectorAll<HTMLElement>('button[aria-expanded], [role="button"][aria-expanded]')]
    .filter((el) => !el.closest('suno-create-assistant, [data-testid="clip-row"]'));
  return visible(candidates.filter((el) => /^v\d/i.test(text(el).trim())));
}

export interface ClipRowInfo {
  row: HTMLElement;
  title: string;
  songId: string;
  status: string;
}

// Each row is `<div data-testid="clip-row" role="group" aria-label="<title>"
// data-clip-status="...">` containing exactly one `<a href="/song/<uuid>">`
// - confirmed in docs/alldom_ja.txt, alldom_en.txt, and docs/showmore.txt.
// This is the only DOM-visible way to resolve a clip's title to its song id
// without touching a private API.
function findClipRows(): ClipRowInfo[] {
  return [...document.querySelectorAll<HTMLElement>('[data-testid="clip-row"]')]
    .map((row) => {
      const title = row.getAttribute('aria-label') ?? '';
      const href = row.querySelector<HTMLAnchorElement>('a[href^="/song/"]')?.getAttribute('href') ?? '';
      const songId = href.match(/\/song\/([^/?#]+)/)?.[1] ?? '';
      const status = row.getAttribute('data-clip-status') ?? '';
      return { row, title, songId, status };
    })
    .filter((info): info is ClipRowInfo => !!info.songId);
}

// Anchor for mounting a per-clip control (e.g. "reuse parameters") next to
// Suno's own row actions, rather than inside its context menu - the menu is
// Base UI portal-rendered and was not observed in any DOM dump, so it is
// unconfirmed and brittle; the visible action-button row is not.
function clipRowActionAnchor(row: HTMLElement): HTMLElement | undefined {
  const likeLabels = getAllClipRowLikeLabels();
  const likeButton = [...row.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .find((btn) => likeLabels.some((l) => (btn.getAttribute('aria-label') ?? '').includes(l)));
  return likeButton?.parentElement ?? undefined;
}

// Find the direct child element of the action container that represents the
// "share" (copy link) action. Placing the reuse parameters button immediately
// after this child (afterend) ensures:
// 1. It sits between the share button and the publish button (if present)
// 2. It stays a direct child of the action-button flex container, preserving
//    proper button gap, height, and vertical center alignment
// 3. It never gets trapped inside Suno's nested publish wrapper div, which
//    would break alignment and hide the button when the clip is unpublished
function findClipRowShareItem(row: HTMLElement): HTMLElement | undefined {
  const container = clipRowActionAnchor(row);
  if (!container) return undefined;

  const shareLabels = getAllClipRowShareLabels();
  const buttons = [...container.querySelectorAll<HTMLElement>('button, [role="button"]')];
  const shareButton = buttons.find((btn) => {
    const label = (btn.getAttribute('aria-label') ?? btn.getAttribute('title') ?? '').toLowerCase();
    return shareLabels.some((l) => label.includes(l.toLowerCase()));
  });

  if (shareButton) {
    let item: HTMLElement = shareButton;
    while (item.parentElement && item.parentElement !== container) {
      item = item.parentElement;
    }
    return item;
  }

  // Fallback: 4th child of the action container (like, dislike, pin, share)
  const children = [...container.children] as HTMLElement[];
  if (children.length >= 4) {
    return children[3];
  }

  return undefined;
}

function clipRowActionPlacement(row: HTMLElement): Placement | undefined {
  const shareItem = findClipRowShareItem(row);
  if (shareItem) {
    return { anchor: shareItem, position: 'afterend' };
  }

  const anchor = clipRowActionAnchor(row);
  if (anchor) {
    return { anchor, position: 'beforeend' };
  }

  return undefined;
}

export class SunoAdapter {
  private isInsertingLyricsTag = false;

  lyricsHeading(): HTMLElement | undefined {
    return lyricsHeading();
  }

  lyricsAnchor(): HTMLElement | undefined {
    return lyricsHeaderRow();
  }

  lyricsEditor(includeHidden = false): HTMLElement | undefined {
    const lexicalEditors = [...document.querySelectorAll<HTMLElement>('[data-lexical-editor="true"], .lyrics-editor-content')];
    const lexicalMatch = includeHidden ? lexicalEditors[0] : visible(lexicalEditors);
    if (lexicalMatch) return lexicalMatch;

    const textareas = [...document.querySelectorAll<HTMLTextAreaElement>('textarea')].filter((el) => {
      return el.closest('#lyrics-wrapper, #lyrics') || el.getAttribute('placeholder')?.includes('歌詞') || /lyrics/i.test(el.getAttribute('placeholder') ?? '');
    });
    if (textareas.length > 0) {
      return includeHidden ? textareas[0] : (visible(textareas) ?? (includeHidden ? textareas[0] : undefined));
    }

    const contentEditables = [...document.querySelectorAll<HTMLElement>('[contenteditable="true"]')].filter((el) => {
      const aria = el.getAttribute('aria-label') ?? '';
      return /歌詞|lyrics/i.test(aria);
    });
    return includeHidden ? contentEditables[0] : visible(contentEditables);
  }

  async insertLyricsTag(rawTag: string): Promise<boolean> {
    if (this.isInsertingLyricsTag) return false;
    this.isInsertingLyricsTag = true;
    try {
      const heading = lyricsHeading();
      if (heading && !isDisabled(heading) && !isLyricsExpanded(heading)) {
        heading.click();
      }

      let editor = this.lyricsEditor();
      if (!editor) {
        const startTime = Date.now();
        while (!editor && Date.now() - startTime < 1200) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        editor = this.lyricsEditor();
        if (!editor && Date.now() - startTime > 400) {
          editor = this.lyricsEditor(true);
        }
      }

      if (!editor) return false;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }

    if (editor instanceof HTMLTextAreaElement) {
      const start = editor.selectionStart ?? editor.value.length;
      const end = editor.selectionEnd ?? editor.value.length;
      const { newText, newCursor } = calculateTagInsertion(editor.value, start, end, rawTag);
      nativeSetValue(editor, newText);
      editor.setSelectionRange(newCursor, newCursor);
      editor.focus();
      return true;
    }

    const selection = window.getSelection();
    let isInside = false;
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      isInside = editor.contains(range.commonAncestorContainer);
    }

    if (!isInside && selection) {
      editor.focus();
      const range = document.createRange();
      const lastNode = findDeepestLastChild(editor);
      if (lastNode.nodeType === Node.TEXT_NODE) {
        const len = (lastNode.textContent ?? '').length;
        range.setStart(lastNode, len);
        range.setEnd(lastNode, len);
      } else {
        range.selectNodeContents(lastNode);
        range.collapse(false);
      }
      selection.removeAllRanges();
      selection.addRange(range);

      // Lexical listens to asynchronous `selectionchange` events to establish
      // its internal EditorState selection. If we dispatch paste synchronously without
      // yielding, Lexical's $getSelection() is still null on first interaction and rejects the insertion.
      await new Promise((resolve) => setTimeout(resolve, 40));
    } else {
      editor.focus();
    }

    const tag = normalizedInsertTag(rawTag);
    const text = (editor.innerText ?? editor.textContent ?? '').trim();
    let atEmptyLine = text.length === 0;

    if (!atEmptyLine && selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const container = range.startContainer;
      const block = (container instanceof HTMLElement ? container : container.parentElement)?.closest('p, div, li');
      if (block) {
        const blockText = (block.textContent ?? '').trim();
        if (blockText.length === 0) {
          atEmptyLine = true;
        }
      }
    }

    const prefix = atEmptyLine ? '' : '\n';
    const insertion = `${prefix}${tag}\n`;

    // 1. Preferred strategy for Lexical: dispatch synthetic paste event
    let pasteSuccess = false;
    try {
      let dt: { getData: (type: string) => string; setData?: (type: string, val: string) => void; types?: readonly string[] } | null = null;
      if (typeof DataTransfer !== 'undefined') {
        const nativeDt = new DataTransfer();
        nativeDt.setData('text/plain', insertion);
        dt = nativeDt;
      } else {
        dt = {
          getData: (type: string) => (type === 'text/plain' ? insertion : ''),
          types: ['text/plain'],
        };
      }

      const pasteEvent = typeof ClipboardEvent !== 'undefined'
        ? new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt as unknown as DataTransfer,
          })
        : new Event('paste', {
            bubbles: true,
            cancelable: true,
          });

      if ((pasteEvent as unknown as { clipboardData?: unknown }).clipboardData !== dt) {
        Object.defineProperty(pasteEvent, 'clipboardData', {
          value: dt,
          configurable: true,
        });
      }
      editor.dispatchEvent(pasteEvent);
      pasteSuccess = pasteEvent.defaultPrevented;
    } catch {
      pasteSuccess = false;
    }

    if (pasteSuccess) {
      return true;
    }

    // 2. Fallback for contenteditable: insertParagraph + insertText + insertParagraph
    try {
      if (prefix.length > 0) {
        dispatchEnter(editor);
      }
      const textInserted = document.execCommand('insertText', false, tag);
      if (textInserted) {
        dispatchEnter(editor);
        return true;
      }
    } catch {
      // ignore and fallback to DOM
    }

    // 3. Fallback: Direct DOM manipulation
    const p = document.createElement('p');
    p.className = 'lyrics-paragraph';
    p.textContent = tag;
    editor.appendChild(p);
    const nextP = document.createElement('p');
    nextP.className = 'lyrics-paragraph';
    nextP.appendChild(document.createElement('br'));
    editor.appendChild(nextP);
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertParagraph' }));

    return true;
    } finally {
      this.isInsertingLyricsTag = false;
    }
  }

  styleHeading(): HTMLElement | undefined {
    return styleHeading();
  }

  optionHeading(): HTMLElement | undefined {
    return optionHeading();
  }

  isDisclosureExpanded(heading: HTMLElement, fallback?: () => boolean): boolean {
    return isDisclosureExpanded(heading, fallback);
  }

  isLyricsExpanded(heading: HTMLElement): boolean {
    return isLyricsExpanded(heading);
  }

  isStyleExpanded(heading: HTMLElement): boolean {
    return isStyleExpanded(heading);
  }

  isOptionExpanded(heading: HTMLElement): boolean {
    return isOptionExpanded(heading);
  }

  isAdvancedTab(): boolean {
    const tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
    if (tabs.length === 0) {
      return !!this.styleAnchor() || !!this.optionsAnchor();
    }
    return tabs.some((tab) => {
      const label = tab.textContent ?? '';
      return /アドバンスト|アドバンスド|advanced/i.test(label) && tab.getAttribute('aria-selected') !== 'false';
    });
  }

  closeDisclosures(): { closedLyrics: boolean; closedStyle: boolean; closedOptions: boolean } {
    const lyrics = lyricsHeading();
    const style = styleHeading();
    const options = optionHeading();

    let closedLyrics = false;
    let closedStyle = false;
    let closedOptions = false;

    if (lyrics && !isDisabled(lyrics) && isLyricsExpanded(lyrics)) {
      lyrics.click();
      closedLyrics = true;
    }
    if (style && !isDisabled(style) && isStyleExpanded(style)) {
      style.click();
      closedStyle = true;
    }
    if (options && !isDisabled(options) && isOptionExpanded(options)) {
      options.click();
      closedOptions = true;
    }

    return { closedLyrics, closedStyle, closedOptions };
  }
  styleTextarea(includeHidden = false): HTMLTextAreaElement | undefined {
    const list = [...document.querySelectorAll<HTMLTextAreaElement>(`${STYLE_WRAPPER} textarea`)];
    if (list.length > 0) return includeHidden ? list[0] : (visible(list) ?? (includeHidden ? list[0] : undefined));
    const textareas = [...document.querySelectorAll<HTMLTextAreaElement>('textarea')].filter((el) => {
      return !el.closest('#lyrics-wrapper') && !el.getAttribute('placeholder')?.includes('歌詞');
    });
    return includeHidden ? textareas[0] : (visible(textareas) ?? (includeHidden ? textareas[0] : undefined));
  }

  styleAnchor(): HTMLElement | undefined {
    return styleHeaderRow() ?? this.styleTextarea(true)?.closest<HTMLElement>(STYLE_WRAPPER) ?? undefined;
  }

  setStylePrompt(value: string): boolean {
    let textarea = this.styleTextarea() ?? this.styleTextarea(true);
    if (!textarea) {
      const heading = styleHeading();
      if (heading && !isDisabled(heading)) {
        heading.click();
        textarea = this.styleTextarea(true);
      }
    }
    if (!textarea) return false;
    nativeSetValue(textarea, value);
    return true;
  }

  getStylePrompt(): string {
    return (this.styleTextarea() ?? this.styleTextarea(true))?.value ?? '';
  }

  getTitle(): string {
    return titleInput()?.value ?? '';
  }

  setTitle(value: string): boolean {
    const input = titleInput();
    if (!input) return false;
    nativeSetValue(input, value);
    return true;
  }

  setTitleReadOnly(readOnly: boolean): void {
    const input = titleInput();
    if (input) input.readOnly = readOnly;
  }

  titleAnchor(): HTMLElement | undefined {
    return titleInput()?.parentElement ?? undefined;
  }

  titleControlAnchor(): HTMLElement | undefined {
    // Confirmed on the live site: titleAnchor() is the rounded title card's
    // icon + input flex row. Let it wrap so the injected control can remain
    // inside that same card on a separate line; mounting at its parent puts
    // it below the separate destination card instead.
    //
    // titleAnchor() itself carries a fixed `height` (56px at the time this
    // was checked, via getComputedStyle on the live site) and every one of
    // its ancestors up to and including a ResizeObserver-driven
    // `overflow: hidden` wrapper mirrors that same px value rather than
    // sizing to content. flex-wrap: wrap alone therefore only makes the
    // second line overflow the card and get clipped/overlap the next card
    // below - it does not make the card taller. Confirmed directly (via a
    // live-site console session against suno.com/create): forcing this
    // element's `height` to `auto` while pinning `min-height` to its
    // original (pre-wrap) height makes every ancestor, including that
    // overflow: hidden wrapper, track the real content height - 56px with
    // one line, and taller once the second line is present - while leaving
    // the single-line case unchanged. `min-height` alone (height left at
    // its default) does nothing: the element's own CSS class sets `height`
    // directly, which wins over min-height for a card no taller than that.
    // The `dataset` flag ensures the original height is captured only once,
    // before this control's own host is mounted into this anchor - reading
    // offsetHeight on a later call (e.g. after Suno recreates this element
    // during a re-render) would otherwise capture the *wrapped* height.
    //
    // Wrapping also drops the input's vertical centering: its line shrinks to
    // the input's own height, so the input rose ~10px. Suno anchors the
    // filled title's floating label chip (a Base UI tooltip) to the input,
    // so the chip rose with it and covered more of the card above (measured
    // live, 2026-12-12: input 637 -> 627; Suno alone already overlaps ~6px).
    // Re-adding the original offset as padding-top restores the input's
    // native position exactly (measured back at 637).
    const anchor = this.titleAnchor();
    if (anchor && !anchor.dataset.sunoAssistantTitleWrap) {
      anchor.dataset.sunoAssistantTitleWrap = 'true';
      const input = titleInput();
      const inputOffset = input ? input.getBoundingClientRect().top - anchor.getBoundingClientRect().top : 0;
      anchor.style.minHeight = `${anchor.offsetHeight}px`;
      if (inputOffset > 0) anchor.style.paddingTop = `${inputOffset}px`;
      anchor.style.height = 'auto';
      anchor.style.flexWrap = 'wrap';
    }
    const section = titleSection();
    if (section && !section.hasAttribute(TITLE_SECTION_ATTRIBUTE)) section.setAttribute(TITLE_SECTION_ATTRIBUTE, '');
    return anchor;
  }

  shortenInspirationLabel(): void {
    const button = visible([...document.querySelectorAll<HTMLButtonElement>('button')].filter((candidate) =>
      text(candidate).replaceAll(/\s+/g, '').includes('インスピレーション')));
    if (!button) return;

    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeValue?.includes('インスピレーション')) node.nodeValue = node.nodeValue.replaceAll('インスピレーション', 'Inspo');
    }
    const accessibleName = button.getAttribute('aria-label');
    if (accessibleName?.includes('インスピレーション')) button.setAttribute('aria-label', accessibleName.replaceAll('インスピレーション', 'Inspo'));
  }

  isCreateButton(candidate: HTMLElement): boolean {
    if (candidate.closest('nav, aside, [role="navigation"]')) return false;
    if (candidate.closest('suno-create-assistant')) return false;
    if (candidate instanceof HTMLButtonElement && candidate.disabled) return false;
    if (candidate.getAttribute('aria-disabled') === 'true') return false;

    const ariaLabel = candidate.getAttribute('aria-label')?.trim() ?? '';
    const textContent = text(candidate);

    const patterns = [
      /^(?:作成|Create)(?:\s*[(（]?\s*\d+.*|[!！])?$/i,
      /^(?:曲|トラック)を作成/i,
      /^Create\s+(?:Song|Track|Music)/i,
    ];

    for (const pattern of patterns) {
      if (pattern.test(ariaLabel) || pattern.test(textContent)) return true;
    }

    const startsWithCreate = ariaLabel.startsWith('作成') || textContent.startsWith('作成')
      || ariaLabel.toLowerCase().startsWith('create') || textContent.toLowerCase().startsWith('create');
    const excluded = /^(?:作成(?:済み|日|中|者)?|プリセットを作成|Created|Create Preset)/i;

    return startsWithCreate && !excluded.test(ariaLabel) && !excluded.test(textContent);
  }

  getCreateButton(): HTMLElement | undefined {
    const candidates = [...document.querySelectorAll<HTMLElement>('main button, main [role="button"], button, [role="button"]')];
    return visible(candidates.filter((candidate) => this.isCreateButton(candidate)));
  }

  triggerCreate(): boolean {
    const button = this.getCreateButton();
    if (!button) return false;

    // A native click is the single final activation after the controller has
    // resolved the title and captured the take. Do not synthesize the full
    // pointer sequence here: current Suno handlers can submit on pointerdown
    // as well as click, which would create two takes.
    button.click();
    return true;
  }

  getDestinationName(): string {
    const input = titleInput();
    if (!input) return '';
    const destKeywords = getAllDestinationKeywords();
    let node: HTMLElement | null = input.parentElement;
    for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
      const parentText = text(node);
      if (destKeywords.some((kw) => parentText.includes(kw))) {
        const candidates = [...node.querySelectorAll<HTMLButtonElement>('button')]
          .map((button) => text(button))
          .filter((value) => value && !destKeywords.some((kw) => value.includes(kw)));
        return candidates.at(-1) ?? '';
      }
    }
    return '';
  }

  workspaceListTrigger(): HTMLButtonElement | undefined {
    return workspaceListTrigger();
  }

  async recentWorkspaceNames(): Promise<string[]> {
    let panel = workspaceListPanel();
    const openedByAssistant = !panel;
    if (!panel) {
      const trigger = workspaceListTrigger();
      if (!trigger) return [];
      trigger.click();
      // The native list is rendered asynchronously by Suno. A small bounded
      // task wait keeps this read limited to the visible UI without relying
      // on requestAnimationFrame, which Chrome can heavily throttle in an
      // unfocused tab.
      for (let attempt = 0; attempt < 10 && !panel; attempt += 1) {
        await nextWorkspacePanelTask();
        panel = workspaceListPanel();
      }
    }

    const names = panel ? workspaceRows(panel).slice(0, WORKSPACE_LIST_LIMIT).map(({ name }) => name) : [];
    if (openedByAssistant) workspaceListTrigger()?.click();
    return names;
  }

  async selectWorkspace(name: string): Promise<boolean> {
    let panel = workspaceListPanel();
    if (!panel) {
      const trigger = workspaceListTrigger();
      if (!trigger) return false;
      trigger.click();
      for (let attempt = 0; attempt < 10 && !panel; attempt += 1) {
        await nextWorkspacePanelTask();
        panel = workspaceListPanel();
      }
    }
    const row = panel && workspaceRows(panel).find((item) => item.name === name)?.row;
    if (!row) return false;
    row.click();
    return true;
  }

  getAudioTitle(): string {
    return audioTitle();
  }

  getModelName(): string {
    return text(modelSelectorButton());
  }

  clipRows(): ClipRowInfo[] {
    return findClipRows();
  }

  clipRowActionAnchor(row: HTMLElement): HTMLElement | undefined {
    return clipRowActionAnchor(row);
  }

  clipRowActionPlacement(row: HTMLElement): Placement | undefined {
    return clipRowActionPlacement(row);
  }

  optionsAnchor(): HTMLElement | undefined {
    // The accordion body and even its outer sibling can be replaced by Suno.
    // The header row (heading plus its reset action) is persistent, so
    // insert immediately after it; this works while the disclosure is
    // closed as well.
    return optionHeaderRow();
  }

  async readOtherOptions(): Promise<OtherOptionsCapture | undefined> {
    const { panel, opened } = await openOptionControls();
    if (!panel || !optionControlsVisible(panel)) return undefined;

    const capture = readOptionControls(panel);
    if (opened) closeOptionControls();
    return capture;
  }

  /**
   * Reads the current option values without touching the page: unlike
   * readOtherOptions() it never opens a collapsed "More Options" disclosure,
   * so it can run on every reconcile pass. Returns undefined while the
   * controls are not visible.
   */
  peekOtherOptions(): OtherOptionsCapture | undefined {
    const panel = optionPanel();
    if (!panel || !optionControlsVisible(panel)) return undefined;
    return readOptionControls(panel);
  }

  async applyOtherOptions(partial: Partial<OtherOptionsSnapshot>): Promise<ApplyResult> {
    // The preset control lives in the persistent header row, so it is
    // usable while "More Options" is collapsed - and on the live site the
    // collapsed controls have a zero-size box (or are not rendered at all),
    // which made every field fail its visibility check and land in
    // `skipped`. Open the disclosure for the duration of the apply and
    // restore the user's collapsed state afterward, like readOtherOptions().
    const { opened } = await openOptionControls();
    try {
      return await this.applyVisibleOtherOptions(partial);
    } finally {
      if (opened) closeOptionControls();
    }
  }

  private async applyVisibleOtherOptions(partial: Partial<OtherOptionsSnapshot>): Promise<ApplyResult> {
    const applied: OtherOptionsKey[] = [];
    const skipped: OtherOptionsKey[] = [];
    if (!optionPanel()) return { applied, skipped: Object.keys(partial) as OtherOptionsKey[] };
    const success = (key: OtherOptionsKey, value: boolean) => (value ? applied.push(key) : skipped.push(key));
    // Confirmed on the live site: Suno can replace the whole options
    // subtree in reaction to a single click (documented reconciliation
    // behavior). Reusing one `panel`/row/button reference across every
    // field meant everything after the first field that actually changed
    // something was clicking/reading stale, detached elements - a click
    // that silently did nothing. Each field below re-fetches the panel
    // right before touching it, and settle() gives Suno's re-render a
    // frame to finish before the next field looks the DOM up again.

    if (partial.excludedStyles !== undefined) {
      const panel = optionPanel();
      const input = panel && excludedStylesInput(panel);
      if (input) nativeSetValue(input, partial.excludedStyles);
      success('excludedStyles', !!input);
      await settle();
    }
    if (partial.vocalGender !== undefined) {
      const panel = optionPanel();
      if (!panel) {
        skipped.push('vocalGender');
      } else {
        const loc = getHostLocale();
        const targetGender = partial.vocalGender;
        const getGenderBtn = (gender: 'male' | 'female'): OptionChoice | undefined => {
          const primary = loc.rows.vocalGender[gender];
          const btn = rowChoice(panel, 'vocalGender', primary);
          if (btn) return btn;
          for (const otherLoc of getAllHostLocales()) {
            const fallbackBtn = rowChoice(panel, 'vocalGender', otherLoc.rows.vocalGender[gender]);
            if (fallbackBtn) return fallbackBtn;
          }
          return undefined;
        };

        if (targetGender === 'none') {
          const maleBtn = getGenderBtn('male');
          const femaleBtn = getGenderBtn('female');
          const active = [maleBtn, femaleBtn].find(selected);
          success('vocalGender', !active || clickIfNeeded(active, true));
        } else {
          const button = getGenderBtn(targetGender);
          success('vocalGender', clickIfNeeded(button, !selected(button)));
        }
      }
      await settle();
    }
    if (partial.duration !== undefined) {
      const panel = optionPanel();
      if (!panel) {
        skipped.push('duration');
      } else {
        const loc = getHostLocale();
        const mode = partial.duration.mode;
        const getDurationBtn = (m: 'custom' | 'auto'): OptionChoice | undefined => {
          const primary = loc.rows.duration[m];
          const btn = rowChoice(panel, 'duration', primary);
          if (btn) return btn;
          for (const otherLoc of getAllHostLocales()) {
            const fallbackBtn = rowChoice(panel, 'duration', otherLoc.rows.duration[m]);
            if (fallbackBtn) return fallbackBtn;
          }
          return undefined;
        };

        // Redesigned UI: in custom mode the Custom/Auto radios are replaced
        // by the seconds slider, and Auto comes back via a reset button.
        const isCustomNow = !!durationSlider(panel);
        let okay: boolean;
        if (mode === 'auto') {
          const autoButton = getDurationBtn('auto');
          okay = isCustomNow
            ? clickIfNeeded(autoButton ?? durationResetButton(panel), true)
            : clickIfNeeded(autoButton, !selected(autoButton));
        } else {
          const customButton = isCustomNow ? undefined : getDurationBtn('custom');
          okay = isCustomNow || clickIfNeeded(customButton, !selected(customButton));
        }
        if (okay && mode === 'custom' && partial.duration.seconds !== undefined) {
          await settle();
          // The seconds control can only appear once the mode switch above
          // has actually rendered, so look it up fresh again afterward.
          const freshPanel = optionPanel() ?? panel;
          const sliderLabel = getRowLabels('duration').find((label) => slider(freshPanel, label));
          if (sliderLabel) {
            okay = await setSlider(sliderLabel, partial.duration.seconds);
          } else {
            const input = rowFor(freshPanel, 'duration')?.querySelector<HTMLInputElement>('input[type="number"]');
            if (input) nativeSetValue(input, String(partial.duration.seconds));
            else okay = false;
          }
        }
        success('duration', okay);
      }
      await settle();
    }
    if (partial.maxMode !== undefined) {
      const panel = optionPanel();
      if (!panel) {
        skipped.push('maxMode');
      } else {
        const loc = getHostLocale();
        const stateKey = partial.maxMode ? 'on' : 'off';
        const getMaxModeBtn = (): OptionChoice | undefined => {
          const primary = loc.rows.maxMode[stateKey];
          const btn = rowChoice(panel, 'maxMode', primary);
          if (btn) return btn;
          for (const otherLoc of getAllHostLocales()) {
            const fallbackBtn = rowChoice(panel, 'maxMode', otherLoc.rows.maxMode[stateKey]);
            if (fallbackBtn) return fallbackBtn;
          }
          return undefined;
        };
        const button = getMaxModeBtn();
        success('maxMode', clickIfNeeded(button, !selected(button)));
      }
      await settle();
    }
    if (partial.weirdness !== undefined) {
      success('weirdness', await setSlider('weirdness', partial.weirdness));
      await settle();
    }
    if (partial.styleInfluence !== undefined) {
      success('styleInfluence', await setSlider('styleInfluence', partial.styleInfluence));
      await settle();
    }
    if (partial.variation !== undefined) {
      success('variation', await setSlider('variation', partial.variation));
      await settle();
    }
    if (partial.audioInfluence !== undefined) {
      success('audioInfluence', await setSlider('audioInfluence', partial.audioInfluence));
      await settle();
    }
    if (partial.personalization !== undefined) {
      const panel = optionPanel();
      if (!panel) {
        skipped.push('personalization');
      } else {
        const loc = getHostLocale();
        const stateKey = partial.personalization.enabled ? 'on' : 'off';
        const getPersonalizationBtn = (): OptionChoice | undefined => {
          const primary = loc.rows.personalization[stateKey];
          const btn = rowChoice(panel, 'personalization', primary);
          if (btn) return btn;
          for (const otherLoc of getAllHostLocales()) {
            const fallbackBtn = rowChoice(panel, 'personalization', otherLoc.rows.personalization[stateKey]);
            if (fallbackBtn) return fallbackBtn;
          }
          return undefined;
        };
        const button = getPersonalizationBtn();
        success('personalization', clickIfNeeded(button, !selected(button)));
      }
    }
    return { applied, skipped };
  }

  async extractSavedStyles(): Promise<SavedStyle[]> {
    const ui = getUiMessages();
    const existing = savedStylesDialog();
    if (existing) {
      const settled = await waitForSavedStyleRows(() => existing);
      return readSavedStyles(settled.dialog ?? existing);
    }
    // Opening Suno's native dialog is racy in two ways: the dialog element can
    // appear before its (asynchronously loaded) list is rendered, and the
    // trigger click can be swallowed while Suno is re-rendering. Retry the
    // whole open -> read -> close cycle instead of failing on the first miss.
    let lastError: Error | undefined;
    for (let attempt = 0; attempt < SAVED_STYLES_ATTEMPTS; attempt += 1) {
      try {
        const styles = await this.openAndReadSavedStyles();
        if (styles.length > 0 || attempt === SAVED_STYLES_ATTEMPTS - 1) return styles;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(ui.feedback.cannotOpenSavedStyles);
      }
      await new Promise((resolve) => setTimeout(resolve, SAVED_STYLES_RETRY_DELAY_MS));
    }
    throw lastError ?? new Error(ui.feedback.cannotOpenSavedStyles);
  }

  private async openAndReadSavedStyles(): Promise<SavedStyle[]> {
    const ui = getUiMessages();
    const trigger = savedStylesTrigger();
    if (!trigger) throw new Error(ui.feedback.cannotOpenSavedStyles);
    // Identify the dialog by "appeared after our click" rather than relying
    // only on its aria-label: a label mismatch used to leave the dialog both
    // visible and unread, with nothing closing it.
    const dialogsBefore = new Set(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
    const findDialog = () => savedStylesDialog(true) ?? newDialogSince(dialogsBefore);
    const suppressor = document.createElement('style');
    suppressor.dataset.sunoCreateAssistant = 'style-dialog-suppressor';
    const dialogSelectors = getAllSavedStyleDialogLabels()
      .map((label) => `[role="dialog"][aria-label*="${label}"]`)
      .concat('[role="dialog"]:not([data-suno-create-assistant-keep])')
      .join(', ');
    suppressor.textContent = `${dialogSelectors} { visibility: hidden !important; }`;
    document.head.append(suppressor);
    // Dialogs that were already open are not ours to hide.
    dialogsBefore.forEach((dialog) => dialog.setAttribute('data-suno-create-assistant-keep', ''));
    trigger.click();
    try {
      // The extension deliberately hides this native dialog while reading
      // it, so the lookup must not require visual visibility.
      const { dialog } = await waitForSavedStyleRows(findDialog);
      if (!dialog) throw new Error(ui.feedback.cannotOpenSavedStyles);
      return readSavedStyles(dialog);
    } finally {
      await closeSavedStylesDialog(trigger, findDialog);
      dialogsBefore.forEach((dialog) => dialog.removeAttribute('data-suno-create-assistant-keep'));
      suppressor.remove();
    }
  }

  observeForm(listener: () => void): () => void {
    // This also fires for the extension's own hosts being moved or
    // removed-and-reinserted (see mount.ts): a mutation record cannot tell
    // "we just moved it" apart from "Suno deleted it", and the latter is
    // exactly what callers need to react to. That is safe to leave
    // unfiltered because reattach()/mount() are idempotent - once a host is
    // back in its correct place, re-running them touches nothing, so the
    // resulting self-triggered pass terminates after one cycle instead of
    // looping.
    const observer = new MutationObserver(listener);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      // Suno can expand/collapse this accordion by changing only attributes;
      // watching them makes the preset control appear after that transition.
      // aria-valuenow / data-selected are the sliders' and toggles' live values,
      // watched so the preset dropdown can notice a manual change.
      attributes: true,
      attributeFilter: ['aria-expanded', 'aria-hidden', 'data-state', 'hidden', 'aria-valuenow', 'data-selected'],
    });
    const inputHandler = () => listener();
    document.addEventListener('input', inputHandler, true);
    document.addEventListener('change', inputHandler, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('input', inputHandler, true);
      document.removeEventListener('change', inputHandler, true);
    };
  }

  /**
   * Installs document-level layout rules for the extension's own hosts that
   * depend on Suno's state, and returns their remover. They live in the page
   * (not in a host's Shadow DOM) because they must see the host's siblings.
   */
  installLayoutStyles(): () => void {
    const style = document.createElement('style');
    style.dataset.sunoCreateAssistant = 'layout';
    // Suno shows a filled input's label as a persistent floating chip (a
    // Base UI tooltip, portal-rendered, pointer-events: none) above the
    // input, and marks the input with data-popup-open exactly while the chip
    // shows: it disappears when the field is empty or "More Options" is
    // collapsed (confirmed live, 2026-12-12). The chip reaches 27px above
    // the Exclude styles card, so the presets row mounted right above that
    // card (12px bottom margin inside its shadow) was half covered. 20px more
    // leaves ~5px of clearance, only while the chip is actually there.
    //
    // The title's chip reaches 34px above the title card, past the 16px
    // column gap, and covered the frame of whatever ends the "More Options"
    // card: Suno's own Personalize card when expanded (Suno alone overlaps
    // it by ~6px), the presets row when collapsed - both end 12px above the
    // card's bottom. 10px more space above the title card while its chip is
    // shown leaves ~4px of clearance in both states (measured live).
    style.textContent = [
      'suno-create-assistant[data-suno-create-assistant="presets"]:has(+ * input[data-popup-open]) { margin-bottom: 20px; }',
      `[${TITLE_SECTION_ATTRIBUTE}]:has(input[data-popup-open]) { margin-top: 10px; }`,
    ].join('\n');
    document.head.append(style);
    return () => style.remove();
  }

  sidebarPlacement(): Placement | undefined {
    // Confirmed on the live site (2026-12-12): the desktop sidebar's nav list
    // (Home ... Library, then the profile row) is one persistent element, but
    // every expand/collapse of the sidebar re-creates *all* of its items, and
    // React then appends them after any foreign node - a host inside the list
    // was left above Home ("the icon moves to a strange position"). The
    // collapsed sidebar also swaps the profile split row for a plain avatar
    // button, which used to break the profile-row anchor entirely (no button
    // until the sidebar was expanded). Sitting right *after* the list, as its
    // sibling, is untouched by both. Only a visible tab counts: a hidden
    // mobile bottom nav carries the same links (a[href="/hooks"] used to be
    // picked from there).
    const tab = visible(document.querySelectorAll<HTMLElement>('[data-testid="navbar-library-tab"], a[href="/create"]'));
    const navList = tab?.parentElement;
    if (navList && visible([navList])) return { anchor: navList, position: 'afterend' };
    return undefined;
  }
}

export function describeSkipped(keys: OtherOptionsKey[], lang?: SupportedLanguage): string {
  const ui = getUiMessages(lang);
  return keys.map((key) => ui.optionLabels[key]).join(ui.separator);
}
