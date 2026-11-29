import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { isMac } from '../platform';
import { ACCENT_COLOR_IDS, ACCENT_COLORS } from '@shared/palette';
import type {
  AccentColor,
  AppSettings,
  PlayerChoice,
  PlayerList,
  TagImportOutcome
} from '@shared/types';

interface Props {
  settings: AppSettings;
  players: PlayerList;
  onClose: () => void;
  onSetDefaultPlayer: (
    player: PlayerChoice,
    appPath?: string | null
  ) => void;
  onSetAccentColor: (color: AccentColor) => void;
  onPlayersChanged: () => void;
  onTagsImported: () => Promise<void> | void;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function fileName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function importSummary(r: TagImportOutcome): string {
  const found = `on ${plural(r.videosMatched, 'video')}`;
  const skipped =
    r.videosSkipped > 0
      ? ` ${plural(r.videosSkipped, 'video')} from the file ${
          r.videosSkipped === 1 ? 'was' : 'were'
        } not found in this library.`
      : '';
  if (r.deletedTagsAdded === 0 && r.tagsAdded === 0) {
    return r.videosSkipped > 0
      ? `Nothing new to add.${skipped}`
      : 'Nothing new to add — this library is already up to date.';
  }
  const parts: string[] = [];
  if (r.deletedTagsAdded > 0) {
    parts.push(plural(r.deletedTagsAdded, 'deleted tag'));
  }
  if (r.tagsAdded > 0) {
    parts.push(`${plural(r.tagsAdded, 'tag')} ${found}`);
  }
  return `Imported ${parts.join(' and ')}.${skipped}`;
}

function errorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/^Error invoking remote method '[^']+': Error: /, '');
}

interface PlayerOption {
  value: PlayerChoice;
  label: string;
  hint?: string;
  disabled?: boolean;
  tag?: string;
}

const SYSTEM_OPTION: PlayerOption = {
  value: 'system',
  label: isMac() ? 'System default (macOS)' : 'System default'
};

// Display labels for the players the main process knows about, in menu order.
// Anything else in players.known is a custom-picked app and gets a tag.
const KNOWN_PLAYER_LABELS: Record<string, string> = {
  VLC: 'VLC',
  MPV: 'MPV',
  IINA: 'IINA',
  'QuickTime Player': 'QuickTime',
  Celluloid: 'Celluloid',
  'GNOME Videos': 'Videos',
  Haruna: 'Haruna',
  SMPlayer: 'SMPlayer'
};
const KNOWN_PLAYER_ORDER = Object.keys(KNOWN_PLAYER_LABELS);

export function SettingsModal({
  settings,
  players,
  onClose,
  onSetDefaultPlayer,
  onSetAccentColor,
  onPlayersChanged,
  onTagsImported
}: Props) {
  const [playerOpen, setPlayerOpen] = useState(false);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagStatus, setTagStatus] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (playerOpen) setPlayerOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, playerOpen]);

  useEffect(() => {
    if (!playerOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.settings-player-dropdown')) return;
      setPlayerOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [playerOpen]);

  const allOptions: PlayerOption[] = useMemo(() => {
    const installed = new Set(players.installed);
    const out: PlayerOption[] = [SYSTEM_OPTION];
    for (const value of KNOWN_PLAYER_ORDER) {
      if (!players.known.includes(value)) continue;
      const isInstalled = installed.has(value);
      out.push({
        value,
        label: KNOWN_PLAYER_LABELS[value]!,
        hint: isInstalled ? undefined : 'not installed',
        disabled: !isInstalled && value === settings.defaultPlayer
      });
    }
    for (const name of players.known) {
      if (KNOWN_PLAYER_ORDER.includes(name)) continue;
      out.push({ value: name, label: name, tag: 'Custom' });
    }
    return out;
  }, [players, settings.defaultPlayer]);

  const currentOption =
    allOptions.find((o) => o.value === settings.defaultPlayer) ?? SYSTEM_OPTION;

  const selectPlayer = async (opt: PlayerOption) => {
    if (opt.value === '__pick') {
      setPlayerOpen(false);
      const picked = await api.pickApp();
      if (picked) {
        onSetDefaultPlayer(picked.name, picked.path);
        onPlayersChanged();
      }
      return;
    }
    if (opt.disabled) return;
    setPlayerOpen(false);
    onSetDefaultPlayer(opt.value);
  };

  const resetDefaults = () => {
    onSetDefaultPlayer('system', null);
    onSetAccentColor('red');
  };

  const exportTags = async () => {
    if (tagBusy) return;
    setTagBusy(true);
    setTagStatus(null);
    try {
      const result = await api.exportTags();
      if (!result.canceled && result.filePath) {
        setTagStatus({
          kind: 'ok',
          text: `Exported your tags to ${fileName(result.filePath)}.`
        });
      }
    } catch (e) {
      setTagStatus({ kind: 'error', text: errorMessage(e) });
    } finally {
      setTagBusy(false);
    }
  };

  const importTags = async () => {
    if (tagBusy) return;
    setTagBusy(true);
    setTagStatus(null);
    try {
      const result = await api.importTags();
      if (result.canceled) return;
      await onTagsImported();
      setTagStatus({ kind: 'ok', text: importSummary(result) });
    } catch (e) {
      setTagStatus({ kind: 'error', text: errorMessage(e) });
    } finally {
      setTagBusy(false);
    }
  };

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 480 }}
      >
        <div className="modal-header">
          <h2>Settings</h2>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className="settings-section">
          <div className="settings-section-label">Default player</div>
          <div className="settings-player-dropdown" ref={wrapRef}>
            <button
              type="button"
              className="settings-player-button"
              onClick={() => setPlayerOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={playerOpen}
            >
              <span>{currentOption.label}</span>
              <span className="chevron" aria-hidden="true">▾</span>
            </button>
            {playerOpen ? (
              <div className="settings-player-menu" role="listbox">
                {allOptions.map((opt) => {
                  const isActive = opt.value === settings.defaultPlayer;
                  return (
                    <button
                      type="button"
                      key={opt.value}
                      role="option"
                      aria-selected={isActive}
                      className={`settings-player-option${
                        isActive ? ' active' : ''
                      }${opt.disabled ? ' disabled' : ''}`}
                      onClick={() => selectPlayer(opt)}
                      title={opt.hint ? `${opt.label} (${opt.hint})` : opt.label}
                    >
                      <span className="check" aria-hidden="true">
                        {isActive ? '✓' : ''}
                      </span>
                      <span>{opt.label}</span>
                      {opt.hint ? (
                        <span className="not-installed">{opt.hint}</span>
                      ) : null}
                      {opt.tag ? (
                        <span className="custom-tag">{opt.tag}</span>
                      ) : null}
                    </button>
                  );
                })}
                <div
                  className="context-menu-separator"
                  style={{ margin: '4px 6px' }}
                />
                <button
                  type="button"
                  className="settings-player-option"
                  onClick={() => selectPlayer({ value: '__pick', label: 'Other…' })}
                >
                  <span className="check" aria-hidden="true" />
                  <span>Other…</span>
                  <span className="custom-tag">{isMac() ? 'choose .app' : 'choose app…'}</span>
                </button>
              </div>
            ) : null}
          </div>
          <div className="settings-subtext">
            {isMac() ? (
              <>
                QuickFlick runs <code>open -a &lt;App&gt; &lt;video&gt;</code> for each
                open. If the app is missing, it falls back to the macOS default.
              </>
            ) : (
              <>
                QuickFlick opens each video in the selected player. If the app
                is missing, it falls back to the system default.
              </>
            )}
          </div>
        </div>

        <div className="settings-divider" />

        <div className="settings-section">
          <div className="settings-section-label">Accent color</div>
          <div className="settings-accent-row" role="radiogroup" aria-label="Accent color">
            {ACCENT_COLOR_IDS.map((id) => {
              const preset = ACCENT_COLORS[id];
              const isActive = id === settings.accentColor;
              return (
                <button
                  type="button"
                  key={id}
                  role="radio"
                  aria-checked={isActive}
                  aria-label={preset.label}
                  title={preset.label}
                  className={`settings-accent-swatch${
                    isActive ? ' active' : ''
                  }`}
                  style={{ backgroundColor: preset.swatch }}
                  onClick={() => onSetAccentColor(id)}
                >
                  {isActive ? (
                    <span className="settings-accent-check" aria-hidden="true">
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="settings-subtext">
            Recolors highlights, focus rings, and the active selection across the app.
          </div>
        </div>

        <div className="settings-divider" />

        <div className="settings-section">
          <div className="settings-section-label">Share tags</div>
          <div className="settings-tag-actions">
            <button
              type="button"
              className="btn"
              onClick={() => void exportTags()}
              disabled={tagBusy}
            >
              Export tags…
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void importTags()}
              disabled={tagBusy}
            >
              Import tags…
            </button>
          </div>
          <div className="settings-subtext">
            Share the tags you added and the tags you deleted with another
            computer. Importing merges the file into this library, keeping your
            existing tags. Videos are matched by file content first, then path.
          </div>
          {tagStatus ? (
            <div className={`settings-tag-status ${tagStatus.kind}`}>
              {tagStatus.text}
            </div>
          ) : null}
        </div>

        <div className="settings-footer">
          <button
            type="button"
            className="settings-reset"
            onClick={resetDefaults}
            title="Restore default player to System default"
          >
            Reset to defaults
          </button>
          <div className="modal-actions" style={{ marginTop: 0 }}>
            <button type="button" className="btn primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
