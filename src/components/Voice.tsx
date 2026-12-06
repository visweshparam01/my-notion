import { useEffect, useState } from 'react';
import { cancelRecording, clearVoiceError, startRecording, stopAndTranscribe, useVoiceState } from '../lib/voice';
import { allPages, createPage, setProp, sortedProps, type Page } from '../lib/store';
import { markdownToJSON, setPageJSON, titleResolver } from '../lib/content';
import { openPage } from '../lib/router';
import { todayISO } from '../lib/util';
import { Icon, Modal, toast } from './ui';

/** Records, transcribes offline with Whisper, and lets the user fix the text before using it. */
export function VoiceRecorder({ title, actionLabel, onText, onClose, extra }: { title: string; actionLabel: string; onText: (t: string) => void; onClose: () => void; extra?: React.ReactNode }) {
  const v = useVoiceState();
  const [text, setText] = useState('');
  const [started, setStarted] = useState(false);
  useEffect(() => {
    startRecording()
      .then(() => setStarted(true))
      .catch(() => {});
    return () => cancelRecording();
  }, []);
  const stop = async () => {
    try {
      const t = await stopAndTranscribe();
      setText((prev) => (prev ? prev + ' ' : '') + t);
    } catch {
      /* error shown from state */
    }
  };
  const again = () => {
    clearVoiceError();
    startRecording().catch(() => {});
  };
  const mm = String(Math.floor(v.seconds / 60)).padStart(1, '0');
  const ss = String(v.seconds % 60).padStart(2, '0');
  return (
    <Modal
      title={title}
      onClose={() => {
        cancelRecording();
        onClose();
      }}
    >
      <div className="voice">
        {v.phase === 'recording' && (
          <div className="voice-live">
            <div className="pulse" aria-hidden="true" />
            <p className="voice-time" aria-live="polite">
              Listening {mm}:{ss}
            </p>
            <button className="primary-btn" onClick={stop}>
              <Icon name="stop" size={16} /> Stop and transcribe
            </button>
          </div>
        )}
        {v.phase === 'loading-model' && (
          <div className="voice-live">
            <p>Downloading the speech model (one time only, then it works offline)…</p>
            <progress max={1} value={v.progress} />
          </div>
        )}
        {v.phase === 'transcribing' && <p className="voice-live">Turning speech into text on this device…</p>}
        {v.phase === 'error' && (
          <div className="voice-live">
            <p className="error-text">{v.error}</p>
            <button className="ghost-btn" onClick={again}>
              Try again
            </button>
          </div>
        )}
        {(v.phase === 'idle' && started) || text ? (
          <>
            <textarea className="field voice-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your words will appear here. You can edit them before saving." aria-label="Transcribed text" />
            {extra}
            <div className="modal-actions">
              {v.phase === 'idle' && (
                <button className="ghost-btn" onClick={again}>
                  <Icon name="mic" size={15} /> Record more
                </button>
              )}
              <button className="primary-btn" disabled={!text.trim() || v.phase === 'recording' || v.phase === 'transcribing'} onClick={() => onText(text.trim())}>
                {actionLabel}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

/** Floating mic: quickest way to catch a thought. Saves to an Inbox page or as a new insight row. */
export function QuickCapture() {
  const [open, setOpen] = useState(false);
  const dbs = allPages().filter((p) => p.kind === 'database' && !p.deletedAt && !p.isTemplate);
  const [target, setTarget] = useState(() => localStorage.getItem('captureTarget') || 'note');
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const save = async (text: string) => {
    localStorage.setItem('captureTarget', target);
    const words = text.split(/\s+/).slice(0, 8).join(' ').replace(/[.,;:!?]+$/, '');
    let id: string;
    const db = dbs.find((d) => d.id === target);
    if (db) {
      id = createPage({ dbId: db.id, title: words });
      const dateProp = sortedProps(db).find((p) => p.type === 'date');
      if (dateProp) setProp(id, dateProp.id, todayISO());
    } else {
      id = createPage({ title: words, icon: '🎙️', parentId: inboxId() });
    }
    await setPageJSON(id, markdownToJSON(text, titleResolver(false).resolve));
    setOpen(false);
    toast('Thought saved');
    openPage(id);
  };
  return (
    <>
      <button className="fab" aria-label="Capture a thought by voice (Ctrl+Shift+M)" title="Capture a thought by voice (Ctrl+Shift+M)" onClick={() => setOpen(true)}>
        <Icon name="mic" size={24} />
      </button>
      {open && (
        <VoiceRecorder
          title="Capture a thought"
          actionLabel="Save thought"
          onClose={() => setOpen(false)}
          onText={save}
          extra={
            <label className="capture-target">
              <span>Save to</span>
              <select className="field" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="note">New note in Inbox</option>
                {dbs.map((d) => (
                  <option key={d.id} value={d.id}>
                    New row in {d.title || 'Untitled database'}
                  </option>
                ))}
              </select>
            </label>
          }
        />
      )}
    </>
  );
}

function inboxId(): string {
  const existing = allPages().find((p: Page) => p.title === 'Inbox' && !p.parentId && !p.deletedAt && !p.dbId && p.kind === 'page');
  return existing ? existing.id : createPage({ title: 'Inbox', icon: '📥' });
}
