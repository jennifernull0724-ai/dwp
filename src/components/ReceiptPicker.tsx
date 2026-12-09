import { useRef } from 'react';
import { Button } from '@fluentui/react-components';
import { Camera24Regular, Image24Regular, DocumentPdf24Regular } from '@fluentui/react-icons';

/** Take a photo, choose existing photos, or upload PDFs. Each chosen file is handed straight to the caller. */
export function ReceiptPicker({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const pdf = useRef<HTMLInputElement>(null);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length) onFiles(list);
  };
  return (
    <div className="row">
      <Button size="large" disabled={disabled} icon={<Camera24Regular />} onClick={() => camera.current?.click()}>
        Take Picture
      </Button>
      <Button size="large" disabled={disabled} icon={<Image24Regular />} onClick={() => gallery.current?.click()}>
        Choose Photo
      </Button>
      <Button size="large" disabled={disabled} icon={<DocumentPdf24Regular />} onClick={() => pdf.current?.click()}>
        Upload PDF
      </Button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={take} />
      <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={take} />
      <input ref={pdf} type="file" accept="application/pdf" multiple hidden onChange={take} />
    </div>
  );
}
