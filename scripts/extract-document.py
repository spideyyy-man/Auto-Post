import json, sys
from pathlib import Path
from pypdf import PdfReader
f = Path(sys.argv[1])
if f.suffix.lower() != '.pdf' or f.stat().st_size > 50*1024*1024:
    raise ValueError('Invalid PDF source.')
reader = PdfReader(f)
if reader.is_encrypted:
    raise ValueError('Encrypted PDFs are not supported.')
parts = []
for i, page in enumerate(reader.pages[:20]):
    text = page.extract_text() or ''
    parts.append(f'Page {i+1}:\n{text[:3000]}')
    if sum(map(len,parts)) >= 12000:
        break
print(json.dumps({'kind':'document','pages':len(reader.pages),'pagesRead':len(parts),'text':'\n\n'.join(parts)[:12000],'scope':'Text extraction only, up to 20 pages and 12,000 characters. No OCR or interpretation of figures.'}, ensure_ascii=True))
