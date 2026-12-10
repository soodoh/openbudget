---
"web": minor
---

Add an Attachments panel to the account register. A paperclip action on each transaction row opens a right-side panel that lists the transaction's Attachments with filename and size.

- `Owner` and `Editor` can upload images and PDFs by drag-and-drop or the file picker (which offers the camera and photo library on mobile web), and delete an Attachment after confirming. A `Viewer` can still preview and download, but sees no upload zone or delete action.
- Images open in a lightbox; PDFs open in a new tab or download. Errors from the API (unsupported type, too large, too many) show inline and add nothing to the list.
