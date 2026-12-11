// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SunoAdapter } from '../src/suno/adapter';

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 40 } as DOMRect);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('SunoAdapter title mount anchor', () => {
  it('makes the title card row wrap so Auto title can occupy its own line inside it', () => {
    document.body.innerHTML = `
      <section id="title-card">
        <div id="title-row"><input placeholder="曲名(任意)" /></div>
        <div>保存先…<button>Workspace</button></div>
      </section>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.titleAnchor()).toBe(document.querySelector('#title-row'));
    expect(adapter.titleControlAnchor()).toBe(document.querySelector('#title-row'));
    expect(document.querySelector<HTMLElement>('#title-row')!.style.flexWrap).toBe('wrap');
  });

  it('marks the title card\'s top-level block in the create column for the floating-label spacing rule', () => {
    document.body.innerHTML = `
      <div id="column">
        <div id="options-card"><div role="button" aria-expanded="false">その他のオプション</div></div>
        <div id="title-section"><div><div id="title-row"><input placeholder="曲名(任意)" /></div><div>保存先…<button>Workspace</button></div></div></div>
      </div>
    `;

    new SunoAdapter().titleControlAnchor();
    expect(document.querySelector('[data-suno-assistant-title-section]')).toBe(document.querySelector('#title-section'));
  });

  it('keeps the input at its native vertical offset once the row wraps', () => {
    // Wrapping shrinks the input's line to its own height; without the
    // padding the input (and Suno's floating label chip anchored to it)
    // rose by its original centering offset.
    document.body.innerHTML = `
      <section id="title-card">
        <div id="title-row"><input placeholder="曲名(任意)" /></div>
        <div>保存先…<button>Workspace</button></div>
      </section>
    `;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      return (this.tagName === 'INPUT' ? { top: 637, width: 300, height: 37 } : { top: 627, width: 400, height: 56 }) as DOMRect;
    });

    new SunoAdapter().titleControlAnchor();
    expect(document.querySelector<HTMLElement>('#title-row')!.style.paddingTop).toBe('10px');
  });
});

describe('SunoAdapter workspace switcher', () => {
  it('reads the first ten visible native workspace rows and delegates selection to the matching row', async () => {
    const rows = Array.from({ length: 11 }, (_, index) => `
      <div role="button" tabindex="0"><span>Workspace ${index + 1}</span><span>${index + 1} songs</span></div>
    `).join('');
    document.body.innerHTML = `
      <button id="workspace-trigger">ワークスペース</button>
      <section id="workspace-panel" style="display:none">
        <input aria-label="ワークスペースを検索" />
        <div role="button" tabindex="0"><span>新しいworkspaceを作成</span></div>
        ${rows}
      </section>
    `;
    const trigger = document.querySelector<HTMLButtonElement>('#workspace-trigger')!;
    const panel = document.querySelector<HTMLElement>('#workspace-panel')!;
    trigger.addEventListener('click', () => { panel.style.display = panel.style.display === 'none' ? 'block' : 'none'; });
    const selected = vi.fn();
    document.querySelectorAll<HTMLElement>('#workspace-panel [role="button"]').forEach((row) => {
      row.addEventListener('click', () => selected(row.querySelector('span')?.textContent));
    });

    const adapter = new SunoAdapter();
    await expect(adapter.recentWorkspaceNames()).resolves.toEqual(Array.from({ length: 10 }, (_, index) => `Workspace ${index + 1}`));
    expect(panel.style.display).toBe('none');
    await expect(adapter.selectWorkspace('Workspace 2')).resolves.toBe(true);
    expect(selected).toHaveBeenCalledWith('Workspace 2');
  });

});

describe('SunoAdapter style mount anchor', () => {
  it('uses the style header row when present, so controls stay mounted when closed', () => {
    document.body.innerHTML = `
      <section id="styles-card">
        <div id="styles-header"><button>スタイル</button></div>
        <div data-testid="create-form-styles-wrapper"><textarea></textarea></div>
      </section>
    `;
    const adapter = new SunoAdapter();
    expect(adapter.styleAnchor()).toBe(document.querySelector('#styles-header'));
  });

  it('falls back to STYLE_WRAPPER when no style heading exists', () => {
    document.body.innerHTML = `
      <section id="styles-card">
        <div data-testid="create-form-styles-wrapper"><textarea></textarea></div>
      </section>
    `;
    const adapter = new SunoAdapter();
    expect(adapter.styleAnchor()).toBe(document.querySelector('[data-testid="create-form-styles-wrapper"]'));
  });

  it('sets and gets style prompt even when textarea is in a closed/hidden wrapper', () => {
    document.body.innerHTML = `
      <section id="styles-card">
        <div id="styles-header"><button>スタイル</button></div>
        <div data-testid="create-form-styles-wrapper" style="display:none"><textarea></textarea></div>
      </section>
    `;
    const adapter = new SunoAdapter();
    const ok = adapter.setStylePrompt('chill ambient');
    expect(ok).toBe(true);
    expect(adapter.getStylePrompt()).toBe('chill ambient');
  });
});

describe('SunoAdapter options mount anchor', () => {
  it('uses the persistent header row (heading + reset action), not the disclosure body', async () => {
    document.body.innerHTML = `
      <section id="options"><button aria-expanded="false">その他のオプション</button><button aria-label="すべてリセット"></button></section>
      <suno-create-assistant data-suno-create-assistant="presets"></suno-create-assistant>
      <section>曲名<input placeholder="曲名(任意)" />保存先…<button>Workspace</button></section>
    `;

    const adapter = new SunoAdapter();
    const header = document.querySelector<HTMLButtonElement>('button')!;
    expect(adapter.optionsAnchor()).toBe(document.querySelector('#options'));

    const listener = vi.fn();
    const stop = adapter.observeForm(listener);
    header.setAttribute('aria-expanded', 'true');
    await new Promise((resolve) => setTimeout(resolve));
    stop();

    expect(listener).toHaveBeenCalled();
  });

  it('falls back to the heading itself when there is no reset action and no room to expand further', () => {
    document.body.innerHTML = `
      <button>その他のオプション</button>
      <div role="slider" aria-label="奇抜さ" aria-valuenow="50"></div>
      <input placeholder="曲名(任意)" />
    `;
    const adapter = new SunoAdapter();
    // The immediate parent already contains the slider body, so the anchor
    // must stop at the heading rather than swallowing the body into the row.
    expect(adapter.optionsAnchor()).toBe(document.querySelector('button'));
  });

  it('finds a role="button" div heading - confirmed production markup, not a real <button>', () => {
    // Verified against the live site: the disclosure trigger is
    // `<div role="button" tabindex="0" aria-expanded="...">`, never a
    // `<button>`. A selector limited to `button` finds nothing there.
    document.body.innerHTML = `
      <div tabindex="0" role="button" aria-expanded="true">
        <div>その他のオプション</div><div>バリエーション</div>
      </div>
      <input placeholder="曲名(任意)" />
    `;
    const adapter = new SunoAdapter();
    expect(adapter.optionsAnchor()).toBe(document.querySelector('[role="button"]'));
  });

  it('ignores a workspace clip row\'s own "その他のオプション" context-menu button, even when it precedes the real heading in DOM order', () => {
    // Each clip-row in the workspace clip list has a context-menu trigger
    // with the identical aria-label as the "More Options" disclosure
    // heading (confirmed from docs/alldom_ja.txt / alldom_en.txt). DOM
    // order between the create form and the clip list is not a contract,
    // so the clip-row's button is placed first here to prove the exclusion
    // does not merely rely on document order.
    document.body.innerHTML = `
      <div data-testid="clip-row"><button aria-label="その他のオプション" aria-haspopup="menu">…</button></div>
      <button aria-expanded="false">その他のオプション</button>
      <button aria-label="すべてリセット"></button>
    `;
    const adapter = new SunoAdapter();
    const realHeading = document.querySelectorAll('button')[1];
    expect(adapter.optionHeading()).toBe(realHeading);
  });

  it('notifies the listener when its own host is removed, so callers can restore it', async () => {
    // A mutation record cannot distinguish "we just moved this host" from
    // "Suno deleted it"; the extension needs the latter to reach the
    // listener, so host mutations are deliberately left unfiltered (see
    // observeForm's comment for why this does not loop forever).
    document.body.innerHTML = `
      <section id="options"><button>その他のオプション</button></section>
      <suno-create-assistant data-suno-create-assistant="presets"></suno-create-assistant>
    `;
    const adapter = new SunoAdapter();
    const listener = vi.fn();
    const stop = adapter.observeForm(listener);

    document.querySelector('suno-create-assistant')!.remove();
    await new Promise((resolve) => setTimeout(resolve));
    expect(listener).toHaveBeenCalled();

    stop();
  });
});

function optionsPanelFixture(): string {
  // data-selected="true"/"false" and the role="button" heading below are
  // both confirmed from the live site's DOM, not assumed.
  return `
    <section id="options"><div role="button" aria-expanded="true">その他のオプション</div>
      <input placeholder="スタイルを除外" />
      <div>ボーカル性別<button data-selected="false">男性</button><button data-selected="false">女性</button></div>
      <div>長さ<button data-selected="false">カスタム</button><button data-selected="true">Auto</button></div>
      <div>Maxモード<button data-selected="true">オフ</button><button data-selected="false">オン</button></div>
      <div role="slider" aria-label="奇抜さ" aria-valuenow="50"></div>
      <div role="slider" aria-label="バリエーション" aria-valuenow="0"></div>
      <div>パーソナライズ<button data-selected="false">マイ・テイスト</button><button data-selected="true">オフ</button><button data-selected="false" disabled>オン</button></div>
    </section>
  `;
}

describe('SunoAdapter.readOtherOptions', () => {
  it('returns a partial snapshot with the missing control listed as unreadable, instead of failing outright', async () => {
    // "スタイルの影響" is deliberately omitted to simulate a single relabeled
    // or removed control; every other field must still be read. The fixture
    // also has no audio reference attached, so "オーディオの影響" is
    // legitimately absent too (see the readOtherOptions comment on
    // audioInfluence) - both are expected to land in unreadable.
    document.body.innerHTML = optionsPanelFixture();
    const adapter = new SunoAdapter();
    const result = await adapter.readOtherOptions();

    expect(result).toBeDefined();
    expect(result!.unreadable).toEqual(['styleInfluence', 'audioInfluence']);
    expect(result!.snapshot.excludedStyles).toBe('');
    expect(result!.snapshot.weirdness).toBe(50);
    expect(result!.snapshot.variation).toBe(0);
    expect(result!.snapshot.maxMode).toBe(false);
  });

  it('reads selection state via the data-selected attribute, not a class name', async () => {
    // Regression test: the toggle buttons' "selected" class name
    // (hxc-btn-variant-standard) is stale on the live site, which now
    // conveys selection only through data-selected="true"/"false". Relying
    // on the class name alone silently misread every toggle's state.
    document.body.innerHTML = optionsPanelFixture();
    const adapter = new SunoAdapter();
    const result = await adapter.readOtherOptions();

    expect(result!.snapshot.vocalGender).toBe('none');
    expect(result!.snapshot.duration.mode).toBe('auto');
    expect(result!.snapshot.maxMode).toBe(false);
    expect(result!.snapshot.personalization.enabled).toBe(false);
  });

  it('returns undefined only when the options heading itself cannot be found', async () => {
    document.body.innerHTML = '<div>no options here</div>';
    const adapter = new SunoAdapter();
    expect(await adapter.readOtherOptions()).toBeUndefined();
  });
});

// Mirrors the redesigned "More Options" DOM confirmed on the live site
// (2026-12-12): native range inputs instead of role="slider", radio inputs in
// a labelled fieldset for duration/Max Mode/personalization, and a custom
// duration that swaps its radios for a seconds slider plus a reset button.
const durationRadios = `<div><span id="duration-label">長さ</span><button aria-haspopup="dialog" aria-label="長さの詳細情報"></button></div>
  <fieldset aria-labelledby="duration-label"><label><input type="radio" name="duration" value="custom"><span>カスタム</span></label><label><input type="radio" name="duration" value="auto" checked><span>Auto</span></label></fieldset>`;
const durationCustom = `<div><span id="duration-label">長さ</span><button aria-label="自動にリセット: 長さ"></button></div>
  <div role="group"><div><input type="range" aria-label="長さ" aria-valuenow="180" min="10" max="360" step="5" value="180"></div></div>`;

function rangeRow(label: string, value: number, max: number): string {
  return `<div><div><span>${label}</span><button aria-haspopup="dialog" aria-label="${label}の詳細情報"></button></div>
    <div role="group"><div><input type="range" aria-label="${label}" aria-valuenow="${value}" min="0" max="${max}" step="1" value="${value}"></div></div>
    <label><input type="text" aria-label="${label}" value="${value}"></label></div>`;
}

function redesignedOptionsFixture(): string {
  return `
    <section id="options"><div role="button" aria-expanded="true">その他のオプション</div>
      <input placeholder="スタイルを除外" />
      <div><div><span>ボーカル性別</span><button aria-haspopup="dialog" aria-label="ボーカル性別の詳細情報"></button></div>
        <fieldset><button data-selected="false">男性</button><button data-selected="false">女性</button></fieldset></div>
      <div id="duration-row">${durationRadios}</div>
      <div><div><span id="max-label">Maxモード</span><button aria-haspopup="dialog" aria-label="Maxモードの詳細情報"></button></div>
        <fieldset aria-labelledby="max-label"><label><input type="radio" name="max" value="off" checked><span>オフ</span></label><label><input type="radio" name="max" value="on"><span>オン</span></label></fieldset></div>
      ${rangeRow('奇抜さ', 50, 100)}
      ${rangeRow('スタイルの影響', 50, 100)}
      ${rangeRow('バリエーション', 1, 4)}
      <div><div><span>パーソナライズ</span><button aria-haspopup="dialog" aria-label="パーソナライズの詳細情報"></button></div>
        <button>マイ・テイスト</button>
        <fieldset><label><input type="radio" name="personalize" value="off" checked><span>オフ</span></label><label><input type="radio" name="personalize" value="on"><span>オン</span></label></fieldset></div>
    </section>
  `;
}

// Simulates Suno's React handlers: a range input reflects its value into
// aria-valuenow, and the duration row swaps between radios and the slider.
function wireRedesignedOptions(): void {
  document.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.type === 'range') target.setAttribute('aria-valuenow', target.value);
  });
  const durationRow = document.querySelector<HTMLElement>('#duration-row')!;
  durationRow.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLInputElement && target.value === 'custom') durationRow.innerHTML = durationCustom;
    else if (target.getAttribute('aria-label')?.startsWith('自動にリセット')) durationRow.innerHTML = durationRadios;
  });
}

describe('SunoAdapter redesigned "More Options" controls', () => {
  it('reads range inputs and radio choices', async () => {
    document.body.innerHTML = redesignedOptionsFixture();
    const adapter = new SunoAdapter();
    const result = await adapter.readOtherOptions();

    expect(result!.unreadable).toEqual(['audioInfluence']);
    expect(result!.snapshot).toMatchObject({
      vocalGender: 'none',
      duration: { mode: 'auto' },
      maxMode: false,
      weirdness: 50,
      styleInfluence: 50,
      variation: 1,
      personalization: { enabled: false, tasteName: 'マイ・テイスト' },
    });
  });

  it('applies Max Mode via its radio and every slider via its range input', async () => {
    // Reproduces "適用できなかった項目: Maxモード、奇抜さ、スタイルの影響、
    // バリエーション": none of these were found after the redesign.
    document.body.innerHTML = redesignedOptionsFixture();
    wireRedesignedOptions();
    const adapter = new SunoAdapter();

    const result = await adapter.applyOtherOptions({ maxMode: true, weirdness: 30, styleInfluence: 65, variation: 0, personalization: { enabled: true } });

    expect(result.skipped).toEqual([]);
    expect(document.querySelector<HTMLInputElement>('input[name="max"][value="on"]')!.checked).toBe(true);
    expect(document.querySelector<HTMLInputElement>('input[type="range"][aria-label="奇抜さ"]')!.value).toBe('30');
    expect(document.querySelector<HTMLInputElement>('input[type="range"][aria-label="スタイルの影響"]')!.value).toBe('65');
    expect(document.querySelector<HTMLInputElement>('input[type="range"][aria-label="バリエーション"]')!.value).toBe('0');
    expect(document.querySelector<HTMLInputElement>('input[name="personalize"][value="on"]')!.checked).toBe(true);
  });

  it('switches duration to custom seconds on the slider (snapped to its step) and back to auto via the reset button', async () => {
    document.body.innerHTML = redesignedOptionsFixture();
    wireRedesignedOptions();
    const adapter = new SunoAdapter();

    const custom = await adapter.applyOtherOptions({ duration: { mode: 'custom', seconds: 123 } });
    expect(custom.applied).toEqual(['duration']);
    expect(document.querySelector<HTMLInputElement>('input[type="range"][aria-label="長さ"]')!.value).toBe('125');
    const captured = await adapter.readOtherOptions();
    expect(captured!.snapshot.duration).toEqual({ mode: 'custom', seconds: 125 });

    const auto = await adapter.applyOtherOptions({ duration: { mode: 'auto' } });
    expect(auto.applied).toEqual(['duration']);
    expect(document.querySelector<HTMLInputElement>('input[name="duration"][value="auto"]')!.checked).toBe(true);
  });
});

describe('SunoAdapter.peekOtherOptions', () => {
  it('reads the live values and never clicks the disclosure heading', () => {
    document.body.innerHTML = optionsPanelFixture();
    const heading = document.querySelector<HTMLElement>('[role="button"]')!;
    const click = vi.fn();
    heading.addEventListener('click', click);
    const adapter = new SunoAdapter();

    const capture = adapter.peekOtherOptions();
    document.querySelector('[role="slider"]')!.setAttribute('aria-valuenow', '73');

    expect(capture?.snapshot.weirdness).toBe(50);
    expect(adapter.peekOtherOptions()?.snapshot.weirdness).toBe(73);
    expect(click).not.toHaveBeenCalled();
  });

  it('returns undefined without opening anything when the controls are not visible', () => {
    document.body.innerHTML = '<div>no options here</div>';
    expect(new SunoAdapter().peekOtherOptions()).toBeUndefined();
  });
});

describe('SunoAdapter.extractSavedStyles', () => {
  it('extracts only the prompt, excluding the saved style name and date', async () => {
    document.body.innerHTML = `
      <dialog role="dialog" aria-label="保存したスタイル" open>
        <div>
          <button aria-label="Night Train">
            <span>Night Train</span>
            <span><span>minimal synthwave, nocturnal pulse</span><span>保存済み: 2026年9月12日</span></span>
          </button>
        </div>
      </dialog>
    `;

    const adapter = new SunoAdapter();

    await expect(adapter.extractSavedStyles()).resolves.toEqual([
      expect.objectContaining({ name: 'Night Train', prompt: 'minimal synthwave, nocturnal pulse' }),
    ]);
  });
});

describe('SunoAdapter.extractSavedStyles races', () => {
  const rowHtml = (name: string, prompt: string) => `
    <div>
      <button aria-label="${name}"><span>${name}</span></button>
      <span><span>${prompt}</span><span>saved: 3 days ago</span></span>
    </div>`;

  function stubLayout(): () => void {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 10, height: 10, top: 0, left: 0, right: 10, bottom: 10, x: 0, y: 0, toJSON: () => ({}) });
    return () => rect.mockRestore();
  }

  it('waits for rows that render after the dialog element appears', async () => {
    const restore = stubLayout();
    try {
      document.documentElement.lang = 'en';
      document.body.innerHTML = '<button aria-label="View saved style prompts">Open</button>';
      const trigger = document.querySelector<HTMLButtonElement>('button')!;
      trigger.addEventListener('click', () => {
        if (document.querySelector('[role="dialog"]')) {
          document.querySelector('[role="dialog"]')?.remove();
          return;
        }
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="Saved Styles"></div>');
        // The list is loaded asynchronously, well after the dialog exists.
        setTimeout(() => {
          document.querySelector('[role="dialog"]')
            ?.insertAdjacentHTML('beforeend', rowHtml('Night Train', 'minimal synthwave'));
        }, 300);
      });

      const styles = await new SunoAdapter().extractSavedStyles();
      expect(styles.map((style) => style.name)).toEqual(['Night Train']);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      restore();
    }
  });

  it('clicks the real dialog trigger, not the look-alike chip that opens an unlabeled dialog', async () => {
    // Confirmed on suno.com/create: two buttons share this aria-label. The
    // chip (no aria-haspopup) opens a dialog named only via aria-labelledby.
    const restore = stubLayout();
    try {
      document.documentElement.lang = 'ja';
      document.body.innerHTML = `
        <div class="tag-strip">
          <button aria-label="保存したスタイルプロンプトを見る" data-testid="chip">chip</button>
        </div>
        <button aria-label="保存したスタイルプロンプトを見る" aria-haspopup="dialog" data-base-ui-click-trigger="" data-testid="real">real</button>
      `;
      const chip = document.querySelector<HTMLButtonElement>('[data-testid="chip"]')!;
      const real = document.querySelector<HTMLButtonElement>('[data-testid="real"]')!;
      const chipClicked = vi.fn();
      chip.addEventListener('click', chipClicked);
      real.addEventListener('click', () => {
        const open = document.querySelector('[role="dialog"]');
        if (open) {
          open.remove();
          return;
        }
        document.body.insertAdjacentHTML(
          'beforeend',
          `<div role="dialog" aria-label="保存したスタイル">
            <button aria-label="閉じる">x</button>
            <button aria-label="グリッド表示">grid</button>
            <div>
              <button aria-label="Night Train"></button>
              <span><span>Night Train</span><span>minimal synthwave</span><span>7d</span></span>
              <button aria-label="名前を変更">r</button>
              <button aria-label="削除: Night Train">d</button>
            </div>
          </div>`,
        );
      });

      const styles = await new SunoAdapter().extractSavedStyles();
      expect(chipClicked).not.toHaveBeenCalled();
      expect(styles.map((style) => [style.name, style.prompt])).toEqual([['Night Train', 'minimal synthwave']]);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      restore();
    }
  });

  it('finds a saved-styles dialog named only by aria-labelledby and closes it', async () => {
    const restore = stubLayout();
    try {
      document.documentElement.lang = 'ja';
      document.body.innerHTML = '<button aria-label="保存したスタイルプロンプトを見る">Open</button>';
      document.querySelector('button')!.addEventListener('click', () => {
        const open = document.querySelector('[role="dialog"]');
        if (open) {
          open.remove();
          return;
        }
        document.body.insertAdjacentHTML(
          'beforeend',
          `<div role="dialog" aria-labelledby="ttl">
            <h2 id="ttl">保存したスタイル</h2>
            <div>
              <button aria-label="Night Train"></button>
              <span><span>Night Train</span><span>minimal synthwave</span></span>
            </div>
          </div>`,
        );
      });

      const styles = await new SunoAdapter().extractSavedStyles();
      expect(styles.map((style) => style.name)).toEqual(['Night Train']);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      restore();
    }
  });

  it('retries when the first trigger click is swallowed', async () => {
    const restore = stubLayout();
    try {
      document.documentElement.lang = 'en';
      document.body.innerHTML = '<button aria-label="View saved style prompts">Open</button>';
      const trigger = document.querySelector<HTMLButtonElement>('button')!;
      let clicks = 0;
      trigger.addEventListener('click', () => {
        clicks += 1;
        if (clicks === 1) return;
        const open = document.querySelector('[role="dialog"]');
        if (open) {
          open.remove();
          return;
        }
        document.body.insertAdjacentHTML(
          'beforeend',
          `<div role="dialog" aria-label="Saved Styles">${rowHtml('Night Train', 'minimal synthwave')}</div>`,
        );
      });

      const styles = await new SunoAdapter().extractSavedStyles();
      expect(styles.map((style) => style.name)).toEqual(['Night Train']);
    } finally {
      restore();
    }
  });
});

describe('SunoAdapter.applyOtherOptions', () => {
  it('re-fetches the options panel for each field, so a mid-apply DOM replacement does not leave a later field clicking a detached copy', async () => {
    // Reproduces the reported "プリセットを選択しても、値が設定されない" bug:
    // confirmed on the live site, a single click can make Suno replace the
    // whole options subtree. Reusing one `panel` reference across every
    // field meant every field after the first successful mutation was
    // reading/clicking a detached, stale copy. A click on a truly detached
    // element never bubbles to a document-level listener, so this test's
    // listener firing is direct proof the fix re-fetched a live element.
    document.body.innerHTML = optionsPanelFixture();
    const adapter = new SunoAdapter();

    const femaleButton = [...document.querySelectorAll('button')].find((button) => button.textContent === '女性')!;
    femaleButton.addEventListener('click', () => {
      const options = document.querySelector('#options')!;
      options.replaceWith(options.cloneNode(true));
    }, { once: true });

    let maxOnClickSeenOnConnectedElement = false;
    document.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const row = target.closest('div');
      if (target.tagName === 'BUTTON' && target.textContent === 'オン' && row?.textContent?.replaceAll(/\s+/g, '').startsWith('Maxモード')) {
        maxOnClickSeenOnConnectedElement = target.isConnected;
      }
    }, true);

    const result = await adapter.applyOtherOptions({ vocalGender: 'female', maxMode: true });

    expect(result.skipped).not.toContain('maxMode');
    expect(maxOnClickSeenOnConnectedElement).toBe(true);
  });

  it('opens a collapsed "More Options" disclosure to apply, then restores the collapsed state', async () => {
    // Reproduces "適用できなかった項目: Maxモード、奇抜さ、…": the preset
    // control sits in the header row and is usable while the disclosure is
    // collapsed, where the live controls have a zero-size box. Applying
    // without opening it skipped every field.
    document.body.innerHTML = optionsPanelFixture();
    const options = document.querySelector<HTMLElement>('#options')!;
    const heading = options.querySelector<HTMLElement>('[role="button"]')!;
    heading.setAttribute('aria-expanded', 'false');
    const body = document.createElement('div');
    body.id = 'options-body';
    body.dataset.collapsed = 'true';
    body.append(...[...options.children].filter((child) => child !== heading));
    options.append(body);
    heading.addEventListener('click', () => {
      const isExpanded = heading.getAttribute('aria-expanded') === 'true';
      heading.setAttribute('aria-expanded', String(!isExpanded));
      if (isExpanded) body.dataset.collapsed = 'true';
      else delete body.dataset.collapsed;
    });
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      return (this.closest('[data-collapsed]') ? { width: 0, height: 0 } : { width: 100, height: 40 }) as DOMRect;
    });
    const weirdnessSlider = document.querySelector<HTMLElement>('[role="slider"][aria-label="奇抜さ"]')!;
    weirdnessSlider.addEventListener('keydown', (event) => {
      const current = Number(weirdnessSlider.getAttribute('aria-valuenow'));
      weirdnessSlider.setAttribute('aria-valuenow', String(current + ((event as KeyboardEvent).key === 'ArrowRight' ? 1 : -1)));
    });

    const adapter = new SunoAdapter();
    const result = await adapter.applyOtherOptions({ maxMode: true, weirdness: 53 });

    expect(result.skipped).toEqual([]);
    expect(result.applied).toEqual(['maxMode', 'weirdness']);
    expect(weirdnessSlider.getAttribute('aria-valuenow')).toBe('53');
    expect(heading.getAttribute('aria-expanded')).toBe('false');
  });

  it('steps a slider to the exact target value, one keydown per settled frame', async () => {
    // Confirmed on the live site: firing several ArrowRight keydowns back
    // to back with no yield only moves the slider by one step in total.
    // Waiting a frame (settle()) between each keydown is what makes each
    // one register - this test also guards against requestAnimationFrame
    // being unavailable/unpolyfilled in the test environment, which would
    // otherwise hang this test until timeout instead of failing fast.
    document.body.innerHTML = optionsPanelFixture();
    const adapter = new SunoAdapter();
    const weirdnessSlider = document.querySelector<HTMLElement>('[role="slider"][aria-label="奇抜さ"]')!;
    weirdnessSlider.addEventListener('keydown', (event) => {
      const current = Number(weirdnessSlider.getAttribute('aria-valuenow'));
      const delta = (event as KeyboardEvent).key === 'ArrowRight' ? 1 : -1;
      weirdnessSlider.setAttribute('aria-valuenow', String(current + delta));
    });

    const result = await adapter.applyOtherOptions({ weirdness: 57 });

    expect(result.applied).toContain('weirdness');
    expect(weirdnessSlider.getAttribute('aria-valuenow')).toBe('57');
  });

  function sliderReadoutFixture(initialValue: number): string {
    // Confirmed on the live site: the "NN%" readout - and, once revealed,
    // the editable <input> - are always the slider's own nextElementSibling.
    return `
      <section id="options"><div role="button" aria-expanded="true">その他のオプション</div>
        <div role="slider" aria-label="奇抜さ" aria-valuenow="${initialValue}"></div><div class="readout">${initialValue}%</div>
      </section>
    `;
  }

  it('commits a slider value via the double-click readout + Enter fast path, without falling back to arrow stepping', async () => {
    // Confirmed manually on the live site (double-click 奇抜さ's "NN%"
    // readout, type a value, press Enter, click an unrelated toggle, wait
    // ~1-2s): the committed value survives a subsequent unrelated field's
    // mutation - unlike an earlier, reverted attempt that never pressed
    // Enter (see the comment above trySliderFastCommit in adapter.ts).
    document.body.innerHTML = sliderReadoutFixture(50);
    const adapter = new SunoAdapter();
    const panel = document.querySelector<HTMLElement>('#options')!;
    const readout = panel.querySelector<HTMLElement>('.readout')!;
    const slider = panel.querySelector<HTMLElement>('[role="slider"][aria-label="奇抜さ"]')!;
    let arrowKeyDispatched = false;
    slider.addEventListener('keydown', () => { arrowKeyDispatched = true; });

    readout.addEventListener('dblclick', () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = slider.getAttribute('aria-valuenow') ?? '';
      input.addEventListener('keydown', (event) => {
        if ((event as KeyboardEvent).key !== 'Enter') return;
        slider.setAttribute('aria-valuenow', input.value);
        input.replaceWith(readout);
        readout.textContent = `${input.value}%`;
      });
      readout.replaceWith(input);
    });

    const result = await adapter.applyOtherOptions({ weirdness: 80 });

    expect(result.applied).toContain('weirdness');
    expect(panel.querySelector('[role="slider"][aria-label="奇抜さ"]')!.getAttribute('aria-valuenow')).toBe('80');
    expect(arrowKeyDispatched).toBe(false);
  });

  it('falls back to arrow-key stepping when double-clicking the readout reveals no input', async () => {
    document.body.innerHTML = sliderReadoutFixture(50);
    const adapter = new SunoAdapter();
    const panel = document.querySelector<HTMLElement>('#options')!;
    const slider = panel.querySelector<HTMLElement>('[role="slider"][aria-label="奇抜さ"]')!;
    slider.addEventListener('keydown', (event) => {
      const current = Number(slider.getAttribute('aria-valuenow'));
      const delta = (event as KeyboardEvent).key === 'ArrowRight' ? 1 : -1;
      slider.setAttribute('aria-valuenow', String(current + delta));
    });

    const result = await adapter.applyOtherOptions({ weirdness: 53 });

    expect(result.applied).toContain('weirdness');
    expect(slider.getAttribute('aria-valuenow')).toBe('53');
  });

  it('falls back to arrow-key stepping when the fast-commit path reveals an input but the value is never actually reflected back', async () => {
    // Guards against trusting a "looks committed" result: if Enter is
    // dispatched but aria-valuenow does not end up matching afterward,
    // trySliderFastCommit() must report failure rather than a false
    // success, so setSlider() falls through to the proven arrow-key path.
    document.body.innerHTML = sliderReadoutFixture(50);
    const adapter = new SunoAdapter();
    const panel = document.querySelector<HTMLElement>('#options')!;
    const readout = panel.querySelector<HTMLElement>('.readout')!;
    const slider = panel.querySelector<HTMLElement>('[role="slider"][aria-label="奇抜さ"]')!;
    let arrowKeyDispatched = false;
    slider.addEventListener('keydown', (event) => {
      arrowKeyDispatched = true;
      const current = Number(slider.getAttribute('aria-valuenow'));
      const delta = (event as KeyboardEvent).key === 'ArrowRight' ? 1 : -1;
      slider.setAttribute('aria-valuenow', String(current + delta));
    });

    readout.addEventListener('dblclick', () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = slider.getAttribute('aria-valuenow') ?? '';
      // Deliberately never updates aria-valuenow, simulating a commit that
      // silently does not take effect.
      readout.replaceWith(input);
    });

    const result = await adapter.applyOtherOptions({ weirdness: 55 });

    expect(result.applied).toContain('weirdness');
    expect(slider.getAttribute('aria-valuenow')).toBe('55');
    expect(arrowKeyDispatched).toBe(true);
  });
});

describe('SunoAdapter triggerCreate', () => {
  it('triggers create button with credit counts and ignores navigation buttons', () => {
    document.body.innerHTML = `
      <nav><button>作成</button></nav>
      <main>
        <button id="create-btn"><span>作成</span> <span>10</span></button>
      </main>
    `;

    const adapter = new SunoAdapter();
    const createButton = document.querySelector('#create-btn')!;
    let clicks = 0;
    let pointerdowns = 0;
    let mousedowns = 0;
    createButton.addEventListener('click', () => { clicks += 1; });
    createButton.addEventListener('pointerdown', () => { pointerdowns += 1; });
    createButton.addEventListener('mousedown', () => { mousedowns += 1; });

    const result = adapter.triggerCreate();
    expect(result).toBe(true);
    expect(clicks).toBe(1);
    expect(pointerdowns).toBe(0);
    expect(mousedowns).toBe(0);
  });

  it('triggers create button matching aria-label and role=button', () => {
    document.body.innerHTML = `
      <main>
        <div role="button" aria-label="Create Song" id="create-div">Create</div>
      </main>
    `;

    const adapter = new SunoAdapter();
    let clicked = false;
    document.querySelector('#create-div')!.addEventListener('click', () => {
      clicked = true;
    });

    const result = adapter.triggerCreate();
    expect(result).toBe(true);
    expect(clicked).toBe(true);
  });

  it('returns false when create button is disabled', () => {
    document.body.innerHTML = `
      <main>
        <button disabled>作成 10</button>
      </main>
    `;

    const adapter = new SunoAdapter();
    const result = adapter.triggerCreate();
    expect(result).toBe(false);
  });

  it('detects create buttons and gets title from input', () => {
    document.body.innerHTML = `
      <section>
        <div><input placeholder="曲名(任意)" value="My Song {{TAKE}}" /></div>
        <div>保存先…<button>Workspace</button></div>
      </section>
      <main>
        <button id="create-btn">作成 10</button>
        <button id="other-btn">その他</button>
        <suno-create-assistant><button id="assistant-btn">作成</button></suno-create-assistant>
      </main>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.getTitle()).toBe('My Song {{TAKE}}');

    const createBtn = document.querySelector<HTMLElement>('#create-btn')!;
    const otherBtn = document.querySelector<HTMLElement>('#other-btn')!;
    const assistantBtn = document.querySelector<HTMLElement>('#assistant-btn')!;

    expect(adapter.isCreateButton(createBtn)).toBe(true);
    expect(adapter.isCreateButton(otherBtn)).toBe(false);
    expect(adapter.isCreateButton(assistantBtn)).toBe(false);
    expect(adapter.getCreateButton()).toBe(createBtn);
  });
});

describe('SunoAdapter sidebarPlacement', () => {
  // Confirmed on the live site (2026-12-12): every expand/collapse re-creates
  // all nav items (React appends them after any foreign node), while the list
  // element itself persists - so the host sits right after the list.
  it('places after the visible sidebar nav list', () => {
    document.body.innerHTML = `
      <aside class="group/sidebar">
        <div id="nav" class="flex flex-col gap-px px-3">
          <a href="/discover">ホーム</a>
          <a href="/create">作成</a>
          <a href="/me" data-testid="navbar-library-tab">ライブラリ</a>
          <div class="hxc-btn-split-root"><a href="/@someone">someone</a></div>
        </div>
        <div class="min-h-2 flex-1"></div>
      </aside>
    `;

    const placement = new SunoAdapter().sidebarPlacement();
    expect(placement).toEqual({ anchor: document.querySelector('#nav'), position: 'afterend' });
  });

  it('still finds the list in the collapsed sidebar, where the profile split row is replaced by a plain avatar button', () => {
    document.body.innerHTML = `
      <aside class="group/sidebar" data-collapsed="true">
        <div id="nav" class="flex flex-col gap-px px-3">
          <a href="/discover">ホーム</a>
          <a href="/create">作成</a>
          <a href="/me" data-testid="navbar-library-tab">ライブラリ</a>
          <div><button data-testid="profile-menu-button">someone</button></div>
        </div>
      </aside>
    `;

    const placement = new SunoAdapter().sidebarPlacement();
    expect(placement).toEqual({ anchor: document.querySelector('#nav'), position: 'afterend' });
  });

  it('skips the hidden mobile bottom nav, which carries the same links, and ignores the logo link', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this.closest('[data-mobile-nav]') ? { width: 0, height: 0 } : { width: 100, height: 40 }) as DOMRect;
    });
    document.body.innerHTML = `
      <div data-mobile-nav><a href="/create">作成</a><a href="/me" data-testid="navbar-library-tab">ライブラリ</a><a href="/hooks">Hooks</a></div>
      <aside class="group/sidebar">
        <div id="logo"><a href="/discover">SUNO</a></div>
        <div id="nav"><a href="/discover">ホーム</a><a href="/create">作成</a></div>
      </aside>
    `;

    const placement = new SunoAdapter().sidebarPlacement();
    expect(placement).toEqual({ anchor: document.querySelector('#nav'), position: 'afterend' });
  });

  it('returns undefined when no sidebar nav can be found', () => {
    document.body.innerHTML = '<div>no nav</div>';
    expect(new SunoAdapter().sidebarPlacement()).toBeUndefined();
  });
});

describe('SunoAdapter layout styles', () => {
  it('installs the floating-label clearance rule for the presets row and removes it on teardown', () => {
    const remove = new SunoAdapter().installLayoutStyles();
    const style = document.head.querySelector<HTMLStyleElement>('style[data-suno-create-assistant="layout"]');
    expect(style?.textContent).toContain('[data-suno-create-assistant="presets"]:has(+ * input[data-popup-open])');
    expect(style?.textContent).toContain('[data-suno-assistant-title-section]:has(input[data-popup-open])');
    remove();
    expect(document.head.querySelector('style[data-suno-create-assistant="layout"]')).toBeNull();
  });
});

describe('SunoAdapter lyricsHeading', () => {
  it('finds role="button" or button element with 歌詞 or Lyrics', () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-btn" role="button" tabindex="0" aria-expanded="true">歌詞</div>
      </section>
      <section id="styles">
        <div role="button" tabindex="0">スタイル</div>
      </section>
    `;

    const adapter = new SunoAdapter();
    const heading = adapter.lyricsHeading();
    expect(heading).toBe(document.querySelector('#lyrics-btn'));
  });

  it('finds English Lyrics heading', () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <button id="lyrics-btn" aria-expanded="true">Lyrics</button>
      </section>
    `;

    const adapter = new SunoAdapter();
    const heading = adapter.lyricsHeading();
    expect(heading).toBe(document.querySelector('#lyrics-btn'));
  });

  it('ignores elements inside suno-create-assistant or dialog', () => {
    document.body.innerHTML = `
      <suno-create-assistant>
        <button>歌詞</button>
      </suno-create-assistant>
      <dialog role="dialog">
        <button>歌詞</button>
      </dialog>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.lyricsHeading()).toBeUndefined();
  });
});

describe('SunoAdapter lyricsAnchor and lyricsEditor', () => {
  it('locates lyrics header row as anchor and finds textarea editor', () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-header">
          <div id="lyrics-btn" role="button" tabindex="0" aria-expanded="true">歌詞</div>
        </div>
        <div id="lyrics-wrapper">
          <textarea placeholder="歌詞を入力"></textarea>
        </div>
      </section>
    `;

    const adapter = new SunoAdapter();
    const anchor = adapter.lyricsAnchor();
    expect(anchor).toBe(document.querySelector('#lyrics-header'));

    const editor = adapter.lyricsEditor();
    expect(editor).toBe(document.querySelector('textarea'));
  });

  it('finds Lexical contenteditable editor', () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-header">
          <button role="button" aria-expanded="true">Lyrics</button>
        </div>
        <div class="lyrics-editor-content" contenteditable="true" data-lexical-editor="true">
          <p class="lyrics-paragraph"><br></p>
        </div>
      </section>
    `;

    const adapter = new SunoAdapter();
    const editor = adapter.lyricsEditor();
    expect(editor).toBe(document.querySelector('.lyrics-editor-content'));
  });

  it('inserts tag into textarea and expands disclosure if closed', async () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-header">
          <div id="lyrics-btn" role="button" tabindex="0" aria-expanded="false">歌詞</div>
        </div>
        <div id="lyrics-wrapper">
          <textarea placeholder="歌詞を入力"></textarea>
        </div>
      </section>
    `;

    const btn = document.querySelector('#lyrics-btn')!;
    btn.addEventListener('click', () => {
      btn.setAttribute('aria-expanded', 'true');
    });

    const adapter = new SunoAdapter();
    const result = await adapter.insertLyricsTag('Verse 1');
    expect(result).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    const textarea = document.querySelector('textarea')!;
    expect(textarea.value).toBe('[Verse 1]\n');
  });

  it('appends tag after existing text in textarea', async () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-header">
          <div role="button" tabindex="0" aria-expanded="true">歌詞</div>
        </div>
        <div id="lyrics-wrapper">
          <textarea placeholder="歌詞を入力">Existing line</textarea>
        </div>
      </section>
    `;

    const textarea = document.querySelector('textarea')!;
    textarea.selectionStart = textarea.value.length;
    textarea.selectionEnd = textarea.value.length;

    const adapter = new SunoAdapter();
    await adapter.insertLyricsTag('[Chorus]');
    expect(textarea.value).toBe('Existing line\n[Chorus]\n');
  });

  it('inserts tag with line breaks into Lexical contenteditable via paste listener', async () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-header">
          <div role="button" tabindex="0" aria-expanded="true">歌詞</div>
        </div>
        <div class="lyrics-editor-content" contenteditable="true" data-lexical-editor="true">
          <p class="lyrics-paragraph">Intro line</p>
        </div>
      </section>
    `;

    const editor = document.querySelector<HTMLElement>('.lyrics-editor-content')!;
    let pastedText = '';
    editor.addEventListener('paste', (e) => {
      e.preventDefault();
      pastedText = e.clipboardData?.getData('text/plain') ?? '';
      const p = document.createElement('p');
      p.className = 'lyrics-paragraph';
      p.textContent = pastedText.trim();
      editor.appendChild(p);
    });

    const adapter = new SunoAdapter();
    const res = await adapter.insertLyricsTag('Verse 1');
    expect(res).toBe(true);
    expect(pastedText).toBe('\n[Verse 1]\n');
    expect(editor.innerHTML).toContain('[Verse 1]');
  });

  it('inserts tag into contenteditable via DOM fallback if unhandled', async () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-header">
          <div role="button" tabindex="0" aria-expanded="true">歌詞</div>
        </div>
        <div class="lyrics-editor-content" contenteditable="true">
          <p class="lyrics-paragraph"><br></p>
        </div>
      </section>
    `;

    const adapter = new SunoAdapter();
    const res = await adapter.insertLyricsTag('Outro');
    expect(res).toBe(true);
    const editor = document.querySelector<HTMLElement>('.lyrics-editor-content')!;
    expect(editor.innerHTML).toContain('[Outro]');
  });

  it('inserts tag from initially unfocused state after selection synchronization', async () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-header">
          <div role="button" tabindex="0" aria-expanded="true">歌詞</div>
        </div>
        <div class="lyrics-editor-content" contenteditable="true" data-lexical-editor="true">
          <p class="lyrics-paragraph">Existing line</p>
        </div>
      </section>
    `;

    const editor = document.querySelector<HTMLElement>('.lyrics-editor-content')!;
    editor.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const p = document.createElement('p');
      p.className = 'lyrics-paragraph';
      p.textContent = text.trim();
      editor.appendChild(p);
    });

    const adapter = new SunoAdapter();
    const res = await adapter.insertLyricsTag('Chorus');
    expect(res).toBe(true);
    expect(editor.textContent).toContain('[Chorus]');
  });
});

describe('SunoAdapter isAdvancedTab', () => {
  it('detects advanced tab when selected', () => {
    document.body.innerHTML = `
      <div>
        <button role="tab" aria-selected="false">シンプル</button>
        <button role="tab" aria-selected="true">アドバンスト</button>
      </div>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.isAdvancedTab()).toBe(true);
  });

  it('returns false when advanced tab is not selected', () => {
    document.body.innerHTML = `
      <div>
        <button role="tab" aria-selected="true">シンプル</button>
        <button role="tab" aria-selected="false">アドバンスト</button>
      </div>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.isAdvancedTab()).toBe(false);
  });

  it('falls back to anchors when no tabs exist', () => {
    document.body.innerHTML = `
      <section id="styles-card">
        <div id="styles-header"><button>スタイル</button></div>
        <div data-testid="create-form-styles-wrapper"><textarea></textarea></div>
      </section>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.isAdvancedTab()).toBe(true);
  });
});

describe('SunoAdapter closeDisclosures', () => {
  it('clicks only expanded disclosures and leaves closed ones alone', () => {
    document.body.innerHTML = `
      <section id="lyrics">
        <div id="lyrics-head" role="button" aria-expanded="true">歌詞</div>
      </section>
      <section id="styles">
        <div id="styles-head" role="button" aria-expanded="false">スタイル</div>
      </section>
      <section id="options">
        <div id="options-head" role="button" aria-expanded="true">その他のオプション</div>
      </section>
    `;

    const adapter = new SunoAdapter();
    const clicks: string[] = [];
    document.querySelector('#lyrics-head')!.addEventListener('click', () => { clicks.push('lyrics'); });
    document.querySelector('#styles-head')!.addEventListener('click', () => { clicks.push('styles'); });
    document.querySelector('#options-head')!.addEventListener('click', () => { clicks.push('options'); });

    const result = adapter.closeDisclosures();
    expect(result.closedLyrics).toBe(true);
    expect(result.closedStyle).toBe(false); // already false
    expect(result.closedOptions).toBe(true);
    expect(clicks).toEqual(['lyrics', 'options']);
  });
});

describe('SunoAdapter getAudioTitle', () => {
  it('extracts audio title from next sibling of play button as in production DOM', () => {
    document.body.innerHTML = `
      <div class="css-qpmetk e5c85y66">
        <div role="button" tabindex="0" aria-label="オーディオを再生" class="css-bbwqoh e5c85y67" style="border-radius: 8px;">
          <img alt="ドラゴンクエストII 果てしなき世界 (ROADSHOW)のカバーアート" data-src="https://example.com/art.jpg" src="https://example.com/art.jpg">
          <div><svg></svg></div>
        </div>
        <div class="flex min-w-0 flex-1 flex-col">
          <div class="css-14p9rp6 e5c85y68">ドラゴンクエストII 果てしなき世界 (ROADSHOW)</div>
          <div class="css-i9eyaz e5c85y69"><span><span>00:00</span><span>/</span><span>03:20</span></span></div>
        </div>
      </div>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.getAudioTitle()).toBe('ドラゴンクエストII 果てしなき世界 (ROADSHOW)');
  });

  it('supports English Play audio label and pause state', () => {
    document.body.innerHTML = `
      <div>
        <button aria-label="Play audio">
          <img alt="My English Song cover art" src="art.png" />
        </button>
        <div>
          <div>My English Song</div>
          <div>00:15 / 02:40</div>
        </div>
      </div>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.getAudioTitle()).toBe('My English Song');

    // Pause state
    document.querySelector('button')!.setAttribute('aria-label', 'Pause audio');
    expect(adapter.getAudioTitle()).toBe('My English Song');
  });

  it('falls back to cover art img alt attribute if sibling text is missing', () => {
    document.body.innerHTML = `
      <div>
        <div role="button" aria-label="オーディオを再生">
          <img alt="英雄の詩のカバーアート" src="art.png" />
        </div>
      </div>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.getAudioTitle()).toBe('英雄の詩');
  });

  it('returns empty string when no audio card exists', () => {
    document.body.innerHTML = `<div><p>No audio</p></div>`;
    const adapter = new SunoAdapter();
    expect(adapter.getAudioTitle()).toBe('');
  });
});

function clipRowFixture(songId: string, title: string): string {
  // Structure confirmed from docs/alldom_ja.txt / docs/showmore.txt - the
  // <a href="/song/<uuid>"> is the only DOM-visible way to resolve a
  // clip's title to its song id.
  return `
    <div data-testid="clip-row" role="group" aria-label="${title}" data-clip-status="complete">
      <div><a href="/song/${songId}">${title}</a></div>
      <div>
        <button aria-label="クリップに「いいね」"></button>
        <button aria-label="クリップを低評価"></button>
        <button aria-label="クリップをワークスペースに固定"></button>
        <button aria-label="クリップを共有"></button>
      </div>
    </div>
  `;
}

describe('SunoAdapter.clipRows', () => {
  it('extracts title, song id, and status from each clip row', () => {
    document.body.innerHTML = `
      ${clipRowFixture('11111111-1111-1111-1111-111111111111', 'First Song')}
      ${clipRowFixture('22222222-2222-2222-2222-222222222222', 'Second Song')}
    `;
    const adapter = new SunoAdapter();
    const rows = adapter.clipRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ title: 'First Song', songId: '11111111-1111-1111-1111-111111111111', status: 'complete' });
    expect(rows[1]).toMatchObject({ title: 'Second Song', songId: '22222222-2222-2222-2222-222222222222', status: 'complete' });
  });

  it('excludes a row with no resolvable song id', () => {
    document.body.innerHTML = `
      <div data-testid="clip-row" role="group" aria-label="Still generating" data-clip-status="pending"></div>
    `;
    const adapter = new SunoAdapter();
    expect(adapter.clipRows()).toEqual([]);
  });

  it('anchors to the parent of the "like" action button, not the row itself', () => {
    document.body.innerHTML = clipRowFixture('11111111-1111-1111-1111-111111111111', 'First Song');
    const adapter = new SunoAdapter();
    const [row] = adapter.clipRows();
    const likeButton = document.querySelector('[aria-label="クリップに「いいね」"]')!;
    expect(adapter.clipRowActionAnchor(row!.row)).toBe(likeButton.parentElement);
  });

  it('places action after the share button in the action container (between share and publish)', () => {
    document.body.innerHTML = `
      <div data-testid="clip-row" role="group" aria-label="First Song" data-clip-status="complete">
        <div><a href="/song/11111111-1111-1111-1111-111111111111">First Song</a></div>
        <div id="btn-container">
          <button aria-label="クリップに「いいね」"></button>
          <button aria-label="クリップを低評価"></button>
          <button aria-label="クリップをワークスペースに固定"></button>
          <button aria-label="クリップを共有"></button>
          <div class="publish-wrapper">
            <button type="button">公開</button>
          </div>
        </div>
      </div>
    `;
    const adapter = new SunoAdapter();
    const [row] = adapter.clipRows();
    const shareButton = document.querySelector('[aria-label="クリップを共有"]')!;
    expect(adapter.clipRowActionPlacement(row!.row)).toEqual({
      anchor: shareButton,
      position: 'afterend',
    });
  });

  it('places action after the share button when publish button is absent', () => {
    document.body.innerHTML = `
      <div data-testid="clip-row" role="group" aria-label="First Song" data-clip-status="complete">
        <div><a href="/song/11111111-1111-1111-1111-111111111111">First Song</a></div>
        <div>
          <button aria-label="クリップに「いいね」"></button>
          <button aria-label="曲リンクをコピー"></button>
        </div>
      </div>
    `;
    const adapter = new SunoAdapter();
    const [row] = adapter.clipRows();
    const shareButton = document.querySelector('[aria-label="曲リンクをコピー"]')!;
    expect(adapter.clipRowActionPlacement(row!.row)).toEqual({
      anchor: shareButton,
      position: 'afterend',
    });
  });

  it('falls back to action container end when neither share button nor like button is found', () => {
    document.body.innerHTML = `
      <div data-testid="clip-row" role="group" aria-label="First Song" data-clip-status="complete">
        <div><a href="/song/11111111-1111-1111-1111-111111111111">First Song</a></div>
        <div id="btn-container">
          <button>Random Action</button>
        </div>
      </div>
    `;
    const adapter = new SunoAdapter();
    const [row] = adapter.clipRows();
    expect(adapter.clipRowActionPlacement(row!.row)).toBeUndefined();
  });
});

describe('SunoAdapter.getModelName', () => {
  it('reads the model name from the aria-expanded selector button', () => {
    document.body.innerHTML = `
      <button aria-expanded="false">v6</button>
      <div role="button" aria-expanded="true">その他のオプション</div>
    `;
    const adapter = new SunoAdapter();
    expect(adapter.getModelName()).toBe('v6');
  });

  it('returns an empty string when no model selector can be found', () => {
    document.body.innerHTML = `<div role="button" aria-expanded="true">その他のオプション</div>`;
    const adapter = new SunoAdapter();
    expect(adapter.getModelName()).toBe('');
  });

  it('ignores a clip row\'s own aria-expanded elements', () => {
    document.body.innerHTML = `
      <div data-testid="clip-row"><button aria-expanded="false">v6-mini</button></div>
      <button aria-expanded="false">v6</button>
    `;
    const adapter = new SunoAdapter();
    expect(adapter.getModelName()).toBe('v6');
  });
});

describe('SunoAdapter English DOM localization (docs/alldom_en.txt)', () => {
  it('detects English More Options heading and reset button', () => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = `
      <section id="options-card">
        <div id="options-header">
          <div role="button" tabindex="0" aria-expanded="false">
            <span><svg></svg></span>
            <div>
              <div>More Options</div>
              <div>Exclude "acordion", Variety</div>
            </div>
          </div>
          <button type="button" aria-label="Reset All">Reset All</button>
        </div>
        <div id="options-body">
          <div role="slider" aria-label="Weirdness" aria-valuenow="50"></div>
          <div role="slider" aria-label="Style Influence" aria-valuenow="50"></div>
        </div>
      </section>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.optionHeading()).toBeDefined();
    expect(adapter.optionHeading()?.textContent).toContain('More Options');
    expect(adapter.optionsAnchor()).toBe(document.querySelector('#options-header'));
  });

  it('detects English Styles and Lyrics headings', () => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = `
      <section id="lyrics-card">
        <div role="button" tabindex="0" aria-expanded="false">
          <span><svg></svg></span>
          <div>Lyrics</div>
        </div>
      </section>
      <section id="styles-card">
        <div role="button" tabindex="0" aria-expanded="false">
          <span><svg></svg></span>
          <div>
            <div>Styles</div>
            <div>Romantic orchestral ensemble...</div>
          </div>
        </div>
      </section>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.lyricsHeading()).toBeDefined();
    expect(adapter.lyricsHeading()?.textContent).toContain('Lyrics');
    expect(adapter.styleHeading()).toBeDefined();
    expect(adapter.styleHeading()?.textContent).toContain('Styles');
  });

  it('locates English Title input and workspace destination', () => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = `
      <section id="title-card">
        <div id="title-row"><input placeholder="Song Title (Optional)" /></div>
        <div>Save to...<button>Dragon Quest II</button></div>
      </section>
    `;

    const adapter = new SunoAdapter();
    expect(adapter.titleAnchor()).toBe(document.querySelector('#title-row'));
    expect(adapter.titleControlAnchor()).toBe(document.querySelector('#title-row'));
    expect(adapter.getDestinationName()).toBe('Dragon Quest II');
  });

  it('reads all English Other Options panel values', async () => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = `
      <section id="options-card">
        <div role="button" tabindex="0" aria-expanded="true">
          <div>More Options</div>
        </div>
        <div id="options-body">
          <div><input placeholder="Exclude styles" value="techno, metal" /></div>
          <div>
            Vocal Gender
            <div>
              <button data-selected="false">Male</button>
              <button data-selected="true">Female</button>
            </div>
          </div>
          <div>
            Duration
            <div>
              <button data-selected="true">Custom</button>
              <button data-selected="false">Auto</button>
            </div>
            <input type="number" value="150" />
          </div>
          <div>
            Max Mode
            <div>
              <button data-selected="false">Off</button>
              <button data-selected="true">On</button>
            </div>
          </div>
          <div>
            <div role="slider" aria-label="Weirdness" aria-valuenow="65"></div>
            <div role="slider" aria-label="Style Influence" aria-valuenow="80"></div>
            <div role="slider" aria-label="Variety" aria-valuenow="10"></div>
            <div role="slider" aria-label="Audio Influence" aria-valuenow="70"></div>
          </div>
          <div>
            Personalize
            <div>
              <button>My Taste</button>
              <button data-selected="false">Off</button>
              <button data-selected="true">On</button>
            </div>
          </div>
        </div>
      </section>
    `;

    const adapter = new SunoAdapter();
    const result = await adapter.readOtherOptions();
    expect(result).toBeDefined();
    expect(result!.unreadable).toEqual([]);
    expect(result!.snapshot).toEqual({
      excludedStyles: 'techno, metal',
      vocalGender: 'female',
      duration: { mode: 'custom', seconds: 150 },
      maxMode: true,
      weirdness: 65,
      styleInfluence: 80,
      variation: 10,
      audioInfluence: 70,
      personalization: { enabled: true, tasteName: 'My Taste' },
    });
  });

  it('applies values to English Other Options panel', async () => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = `
      <section id="options-card">
        <div role="button" tabindex="0" aria-expanded="true">
          <div>More Options</div>
        </div>
        <div id="options-body">
          <div><input placeholder="Exclude styles" value="" /></div>
          <div>
            Vocal Gender
            <div>
              <button id="male-btn" data-selected="false">Male</button>
              <button id="female-btn" data-selected="false">Female</button>
            </div>
          </div>
          <div>
            Duration
            <div>
              <button id="custom-btn" data-selected="false">Custom</button>
              <button id="auto-btn" data-selected="true">Auto</button>
            </div>
            <input type="number" value="" />
          </div>
          <div>
            Max Mode
            <div>
              <button id="off-btn" data-selected="true">Off</button>
              <button id="on-btn" data-selected="false">On</button>
            </div>
          </div>
          <div>
            <div role="slider" aria-label="Weirdness" aria-valuenow="50"></div>
            <div role="slider" aria-label="Style Influence" aria-valuenow="50"></div>
            <div role="slider" aria-label="Variety" aria-valuenow="0"></div>
            <div role="slider" aria-label="Audio Influence" aria-valuenow="70"></div>
          </div>
          <div>
            Personalize
            <div>
              <button>My Taste</button>
              <button id="pers-off" data-selected="true">Off</button>
              <button id="pers-on" data-selected="false">On</button>
            </div>
          </div>
        </div>
      </section>
    `;

    const maleBtn = document.querySelector<HTMLButtonElement>('#male-btn')!;
    maleBtn.addEventListener('click', () => { maleBtn.setAttribute('data-selected', 'true'); });

    const onBtn = document.querySelector<HTMLButtonElement>('#on-btn')!;
    onBtn.addEventListener('click', () => { onBtn.setAttribute('data-selected', 'true'); });

    const adapter = new SunoAdapter();
    const result = await adapter.applyOtherOptions({
      excludedStyles: 'synthwave',
      vocalGender: 'male',
      maxMode: true,
      weirdness: 50,
      styleInfluence: 50,
      variation: 0,
      audioInfluence: 70,
    });

    expect(result.skipped).toEqual([]);
    expect(document.querySelector<HTMLInputElement>('input[placeholder="Exclude styles"]')!.value).toBe('synthwave');
    expect(maleBtn.getAttribute('data-selected')).toBe('true');
    expect(onBtn.getAttribute('data-selected')).toBe('true');
  });

  it('extracts saved styles from English dialog and ignores actions', async () => {
    document.documentElement.lang = 'en';
    document.body.innerHTML = `
      <button aria-label="View saved style prompts">Open</button>
      <div role="dialog" aria-label="Saved Styles">
        <div>
          <button aria-label="Delete">Delete</button>
          <button aria-label="Rename">Rename</button>
          <button aria-label="Grid View">Grid</button>
        </div>
        <div>
          <button aria-label="Cyberpunk Jazz">
            <span>Cyberpunk Jazz</span>
          </button>
          <span>
            <span>Heavy electronic bass with soprano sax and vocoder</span>
            <span>saved: 3 days ago</span>
          </span>
        </div>
      </div>
    `;

    const adapter = new SunoAdapter();
    const styles = await adapter.extractSavedStyles();
    expect(styles).toHaveLength(1);
    expect(styles[0]?.name).toBe('Cyberpunk Jazz');
    expect(styles[0]?.prompt).toBe('Heavy electronic bass with soprano sax and vocoder');
  });
});
