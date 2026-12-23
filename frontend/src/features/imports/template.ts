// The sample file offered on the upload step: every field an import knows, two example leads
// (reserved example addresses), and an extra column to show that those are kept.
export const TEMPLATE_CSV = [
  'Full Name,Phone,Email,City,Source,Notes,Budget',
  'Asha Rao,+91 98765 43210,asha.rao@example.com,Pune,Website,"Call after 6 pm, prefers WhatsApp",50 lakh',
  'Ravi Kumar,98765 43211,,Mumbai,Referral,,',
  '',
].join('\r\n');

/** Hands a file to the browser's download. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1_000);
}

export function downloadTemplate(): void {
  // The mark at the start tells Excel the file is UTF-8.
  saveBlob(
    new Blob(['\uFEFF', TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' }),
    'scoop-import-template.csv',
  );
}
