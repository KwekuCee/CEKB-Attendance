import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { motion } from 'motion/react';
import { Button } from './Button';
import { renderQrPass, saveQrPass, type SaveOutcome } from '../utils/qrPass';
import type { SavedMyPass } from '../utils/myPassStorage';

interface MyCodeModalProps {
  passes: SavedMyPass[];
  isOpen: boolean;
  onClose: () => void;
  onRemovePass: (memberId: string) => void;
  onCheckInAgain?: () => void;
}

export const MyCodeModal: React.FC<MyCodeModalProps> = ({
  passes,
  isOpen,
  onClose,
  onRemovePass,
  onCheckInAgain,
}) => {
  const [selectedId, setSelectedId] = useState<string>(passes[0]?.memberId || '');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveOutcome, setSaveOutcome] = useState<SaveOutcome | null>(null);

  const activePass =
    passes.find((p) => p.memberId === selectedId) || passes[0] || null;

  useEffect(() => {
    if (!isOpen) return;
    if (passes.length > 0 && !passes.some((p) => p.memberId === selectedId)) {
      setSelectedId(passes[0].memberId);
    }
    setSaveOutcome(null);
  }, [isOpen, passes, selectedId]);

  useEffect(() => {
    if (!isOpen || !activePass?.memberId) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(activePass.memberId, {
      width: 640,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activePass?.memberId]);

  if (!isOpen || !activePass) return null;

  const handleSavePassImage = async () => {
    setSaving(true);
    try {
      const rendered = await renderQrPass(
        {
          id: activePass.memberId,
          fullName: activePass.fullName,
          phone: activePass.phone,
          location: activePass.location,
          occupation: activePass.occupation,
          education: activePass.education,
          foundationClass: activePass.foundationClass,
        },
        activePass.church || 'CEKB Group',
        activePass.lastServiceType || 'Church Service',
        new Date(activePass.savedAt).toLocaleDateString(),
      );
      const outcome = await saveQrPass(rendered, `CEKB_QR_Pass_${activePass.memberId}.png`);
      setSaveOutcome(outcome);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="My Attendance QR Code"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-sm rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-900"
      >
        <div className="bg-slate-950 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-blue-400 text-[22px]">qr_code_2</span>
            <div>
              <h2 className="font-headline font-bold text-sm leading-tight">My Code</h2>
              <p className="text-[11px] text-slate-400">Saved on this browser</p>
            </div>
          </div>
          <Button
            variant="ghost"
            onClick={onClose}
            aria-label="Close My Code"
            className="text-slate-300 hover:text-white hover:bg-slate-800 p-1.5 rounded-xl"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </Button>
        </div>

        <div className="p-5 text-center space-y-4">
          {passes.length > 1 && (
            <div className="flex items-center justify-center gap-1.5 flex-wrap">
              {passes.map((p) => (
                <button
                  key={p.memberId}
                  type="button"
                  onClick={() => setSelectedId(p.memberId)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    p.memberId === activePass.memberId
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {p.fullName.split(' ')[0]}
                </button>
              ))}
            </div>
          )}

          <div>
            <h3 className="font-headline font-extrabold text-xl text-slate-900 leading-tight">
              {activePass.fullName}
            </h3>
            <p className="text-xs font-semibold text-slate-500 mt-0.5">
              {activePass.church || 'CEKB Group'}
            </p>
            <p className="font-mono text-xs font-bold text-blue-700 mt-1">
              ID: {activePass.memberId}
            </p>
          </div>

          <div className="mx-auto w-56 h-56 rounded-2xl border-2 border-slate-200 bg-white p-2 flex items-center justify-center shadow-sm">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Attendance QR code for ${activePass.fullName}`}
                className="w-full h-full object-contain"
              />
            ) : (
              <span className="text-xs text-slate-400 font-semibold">Generating QR code…</span>
            )}
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Show this code to the usher at the entrance so your attendance can be scanned right away.
          </p>

          {saveOutcome && (
            <p className="text-xs font-semibold text-emerald-700">
              {saveOutcome === 'shared' || saveOutcome === 'downloaded'
                ? 'Pass image saved to your phone.'
                : 'Press and hold the QR code image to save it.'}
            </p>
          )}

          <div className="space-y-2 pt-1">
            <Button
              variant="primary"
              onClick={handleSavePassImage}
              disabled={saving}
              className="w-full justify-center"
            >
              <span className="material-symbols-outlined text-[18px]">download</span>
              <span>{saving ? 'Preparing pass…' : 'Save Pass to Phone'}</span>
            </Button>

            <div className="flex gap-2">
              {onCheckInAgain && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    onClose();
                    onCheckInAgain();
                  }}
                  className="flex-1 justify-center text-xs"
                >
                  Check In Form
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => onRemovePass(activePass.memberId)}
                className="text-xs text-rose-600 hover:bg-rose-50 px-3"
              >
                Remove
              </Button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
