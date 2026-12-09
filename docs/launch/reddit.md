# Reddit

One post per subreddit, each written for that group. **Read each sub's rules first.** If self-promotion is not allowed, do not post, or ask the moderators first. Post as a text post and put the link in the body.

Say that you built it. Reddit users dislike hidden promotion much more than open "I made this".

---

## r/LawFirm

**Title:** Free in-browser check for fake redactions and tracked changes before you file or send

```
I built a small free tool after reading about filings where the redacted text could be copied out from under the black boxes. That happened with a 2019 Manafort filing (NPR: https://www.npr.org/2019/01/08/683327144/manafort-allegedly-shared-2016-polling-with-associate-linked-to-russian-intellig) and with some of the Epstein files released in December 2025 (Mediaite: https://www.mediaite.com/media/news/doj-redactions-of-some-epstein-files-easily-revealed-with-copy-and-paste/).

You drop in a PDF or Word file and it tells you:
- text still readable under a black box, and redactions that were marked but never applied
- tracked changes and comments left in Word files
- author, company and template paths in the file details
- client names, ID numbers or account numbers in the text

It then offers a clean copy. For PDFs each page becomes an image, so nothing hidden is left.

The file is never uploaded. It runs in your browser, and you can turn off Wi-Fi after the page loads and it still works. There is no account.

It does not catch everything, and each report lists what it did not check. It is not a replacement for your firm's review process.

https://cleanbeforesend.com/check-pdf-redaction

I'd welcome feedback, especially about files it got wrong. Please describe the file rather than sharing it.
```

---

## r/Paralegal

**Title:** I made a free checklist-style tool for the last check before a filing goes out

```
I built this after reading about court filings with "redactions" you could copy and paste out of the PDF. It's free, and the file stays on your computer (nothing is uploaded).

What it checks before you send:
- PDF: text under black boxes, redactions not applied, comments, attached files, author and other hidden details
- Word: tracked changes, comments, hidden text, author and company names
- Excel: hidden sheets, hidden rows and columns with data, links to other files

There's a setting for "Sending to opposing counsel or a court" that treats hidden text, edit history, comments and ID numbers as high risk.

After the check you can download a clean copy and a PDF report of what was found, which some people may want for their file notes.

https://cleanbeforesend.com/check-pdf-redaction

It won't catch everything, and the report says what it didn't check. Feedback is welcome. If it misses something, tell me which program made the file. Please don't send me any documents.
```

---

## r/humanresources

**Title:** Free tool to check a candidate profile or offer letter for hidden comments and edit history before it goes out

```
I built a free tool that checks Word, PDF and Excel files for things you didn't mean to share before you send them to a client, a hiring manager or a candidate. For example:
- comments and tracked changes ("can we go lower on salary?")
- hidden sheets or rows in a salary spreadsheet
- the author name, company and file path saved in the file details
- ID numbers, phone numbers and emails inside the text

Choose "Sending a candidate profile to a client" and it treats personal details and comments as high risk. Then download a clean copy.

Files are checked in your browser and never uploaded, so it is fine to use on personal data. No account.

https://cleanbeforesend.com

It's rule-based (no AI), and each report lists what it did not check. I'd value feedback from people who send these files every day.
```

---

## r/Accounting

**Title:** Free tool that finds hidden sheets, hidden rows and links to other workbooks before you send an Excel file

```
I built a free checker for Excel files you're about to send outside the company. It finds:
- hidden and "very hidden" sheets (very hidden ones don't show up under right-click → Unhide)
- hidden rows and columns that still hold data
- links to other workbooks, including the folder path and the cached values
- comments and notes, pivot caches that hold the source data, data connections
- author and company names in the file details

A well-known example: during Barclays' 2008 purchase of parts of Lehman Brothers, a spreadsheet with hidden rows was turned into a PDF for the court. The hidden rows became visible, and 179 contracts that were not meant to be part of the deal ended up on the list filed with the court (ABA Journal: https://abajournal.com/news/article/excel_error_by_a_cleary_gottlieb_associate_alters_lehman_asset_deal1).

The file never leaves your browser. No account.

https://cleanbeforesend.com/find-hidden-sheets-excel

The clean copy removes comments and personal details. It does not unhide or delete sheets for you, since only you know which ones should go. Feedback welcome, especially false alarms.
```

---

## r/privacy

**Title:** I built a file checker that runs fully in the browser: photo GPS, document metadata, API keys. How would you verify a claim like that?

```
Clean Before Send reads a file locally (Web Worker, no upload) and shows what it carries besides what you see: GPS position and device serial number in photos, author and edit history in Office files, text under black boxes in PDFs, API keys and ID numbers in any text. Then it makes a clean copy. For photos the clean copy is rebuilt without the metadata blocks, so the image is not re-compressed.

Ways to check that it doesn't upload anything:
- Open DevTools → Network and drop a file in. No request carries the file.
- Load the page, turn off your network, then use it. It still works.
- The response header has Content-Security-Policy connect-src 'self', so the page can't send data to other servers.
- No analytics, no cookies, no account.

Why photos matter: in December 2012 a magazine posted a photo of John McAfee while he was hiding from police, and the GPS data in it showed he was in Guatemala (NPR: https://www.npr.org/sections/thetwo-way/2012/12/04/166487197/betrayed-by-metadata-john-mcafee-admits-hes-really-in-guatemala).

https://cleanbeforesend.com/remove-location-from-photo

The checks are rules, not AI, and each report lists what it did not check. I'd like criticism of the approach as much as bug reports.
```
