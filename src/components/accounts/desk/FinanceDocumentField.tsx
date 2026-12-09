import React, { useRef, useState } from 'react';
import { FileText, Loader2, Upload, X } from 'lucide-react';
import { FINANCE_DOCUMENT_MAX_BYTES, FINANCE_DOCUMENT_TYPES } from '../../../../shared/validation';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { uploadToTicket } from '../../../lib/uploadToTicket';
import { userMessage } from '../../../lib/feedback/errors';
import { FormField } from '../../support-member/SupportParts';
import { secondaryBtn } from './deskShared';

export interface FinanceDocumentValue {
  id: string;
  name: string;
}

/**
 * The optional supporting document of a manual income / expense (20270422000100): uploaded straight to storage with a single-use link, then
 * checked by the server (it exists, its size and its real content type) before it can be attached. `onBusy` tells the form to wait.
 */
export const FinanceDocumentField: React.FC<{
  id: string;
  value: FinanceDocumentValue | null;
  onChange: (doc: FinanceDocumentValue | null) => void;
  onBusy?: (busy: boolean) => void;
  disabled?: boolean;
  testIdPrefix: string;
}> = ({ id, value, onChange, onBusy, disabled, testIdPrefix }) => {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);

  const busy = (b: boolean) => {
    setUploading(b);
    onBusy?.(b);
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!(FINANCE_DOCUMENT_TYPES as readonly string[]).includes(file.type)) return setError('The document must be an image (PNG, JPEG or WebP) or a PDF.');
    if (file.size > FINANCE_DOCUMENT_MAX_BYTES) return setError('Files can be at most 5 MB.');
    setError(null);
    busy(true);
    let fileId: string | null = null;
    try {
      const ticket = await accountsDeskApi.beginDocumentUpload({ fileName: file.name, mimeType: file.type, sizeBytes: file.size });
      fileId = ticket.attachment.id;
      await uploadToTicket(ticket, file, file.type);
      const done = await accountsDeskApi.completeDocumentUpload(fileId);
      onChange({ id: done.id, name: done.name });
    } catch (e) {
      setError(userMessage(e));
      if (fileId) void accountsDeskApi.abortDocumentUpload(fileId).catch(() => undefined);
    } finally {
      busy(false);
    }
  };

  return (
    <FormField label="Supporting document (optional)" htmlFor={id} error={error} hint="An image (PNG, JPEG, WebP) or a PDF, up to 5 MB.">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={pick}
          id={id}
          type="file"
          accept={FINANCE_DOCUMENT_TYPES.join(',')}
          hidden
          data-testid={`${testIdPrefix}-doc-file`}
          onChange={e => {
            void upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button type="button" className={secondaryBtn} onClick={() => pick.current?.click()} disabled={uploading || disabled}>
          {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Upload className="w-3.5 h-3.5" aria-hidden="true" />}
          {uploading ? 'Uploading...' : value ? 'Replace document' : 'Upload document'}
        </button>
        {value && (
          <span className="inline-flex items-center gap-1 text-xs text-slate-700 bg-slate-100 rounded-lg px-2 py-1" data-testid={`${testIdPrefix}-doc-name`}>
            <FileText className="w-3.5 h-3.5" aria-hidden="true" /> {value.name}
            <button type="button" onClick={() => onChange(null)} aria-label="Remove the document" className="text-slate-400 hover:text-slate-700">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
    </FormField>
  );
};
