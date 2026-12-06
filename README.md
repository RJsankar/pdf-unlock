# PDF Unlock
Remove the password from one or many PDFs (same password for all) entirely in your browser, using qpdf compiled to WebAssembly.
Files are never uploaded; a strict CSP blocks any outside network calls.

- 1 file in → unlocked PDF out. 2+ files → one `unlocked_pdfs.zip`.
- Up to 50 files per batch. Per-file status shown; wrong-password files are skipped, the rest still download.
- You must know the password. This does not crack passwords.
