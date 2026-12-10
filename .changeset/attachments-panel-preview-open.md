---
"web": patch
---

Fix the Attachments panel offering a broken **Preview** for HEIC photos. Only JPEG, PNG and WebP Attachments open in the lightbox; HEIC and PDF Attachments get **Open**, which loads the file in a new tab. When **Open** fails, the panel now shows the server's error message (for example "Attachment file not found") instead of only the status code.
