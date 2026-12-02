import React, { useEffect, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material';
import QRCode from 'qrcode';
import { RouteTransfer } from './routeTransfer';
import { locale, t } from './i18n';
import { useLanguage } from './useLanguage';

export default function RouteShare({ transfer }: { transfer: RouteTransfer | null }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [expires, setExpires] = useState('');
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setOpen(false); setBusy(false); setAccepted(false); setLink(''); setError(''); setQr(''); }, [transfer]);
  const close = () => { setOpen(false); setBusy(false); setAccepted(false); };
  useEffect(() => {
    if (!open || !accepted || !transfer) return;
    const controller = new AbortController();
    setBusy(true); setError('');
    (async () => {
      try {
        const response = await fetch(`${process.env.REACT_APP_BACKEND_URL || ''}/shared_routes`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(transfer), signal: controller.signal,
        });
        if (!response.ok) {
          const detail = await response.json().catch(() => ({}));
          const message = response.status === 503 && detail.detail === 'Route sharing is not configured'
            ? t('share.notConfigured')
            : response.status === 429
              ? t('share.tooMany')
              : response.status === 413
                ? t('share.tooLarge')
                : t('share.failed');
          throw new Error(message);
        }
        const data = await response.json();
        const code = await QRCode.toDataURL(data.url, { width: 280, margin: 2 });
        if (!controller.signal.aborted) { setLink(data.url); setExpires(data.expiresAt); setQr(code); }
      } catch (err) {
        if (!controller.signal.aborted) { setError((err as Error).message); setAccepted(false); }
      } finally { if (!controller.signal.aborted) setBusy(false); }
    })();
    return () => controller.abort();
  }, [open, accepted, transfer]);
  return <>
    <Button disabled={!transfer} onClick={() => { setOpen(true); setBusy(false); setError(''); setAccepted(false); setLink(''); setQr(''); }}>{t('share.open')}</Button>
    <Dialog open={open} onClose={close}>
      <DialogTitle>{t('share.title')}</DialogTitle>
      <DialogContent>
        <p>{t('share.notice')}</p>
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">{t('share.busy')}</p>}
        {link && <>
          <img src={qr} alt={t('share.qrAlt')} width={280} height={280} />
          <p>{t('share.scan')}</p>
          <p>{t('share.paste')}</p>
          <TextField label={t('share.link')} value={link} fullWidth InputProps={{ readOnly: true }} />
          <Button onClick={async () => { try { await navigator.clipboard.writeText(link); } catch (_) { setError(t('share.copyFailed')); } }}>{t('share.copy')}</Button>
          <p>{t('share.validUntil', { date: new Date(expires).toLocaleDateString(locale()) })}</p>
        </>}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{t('common.close')}</Button>
        {!link && <Button disabled={busy} onClick={() => setAccepted(true)}>{t('share.create')}</Button>}
      </DialogActions>
    </Dialog>
  </>;
}
