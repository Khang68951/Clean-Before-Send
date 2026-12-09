# Show HN

Submit at news.ycombinator.com/submit. Put the URL in the URL field and the text below in the text field.
HN shows no formatting except blank lines between paragraphs and `*italics*`; lists are plain lines.

**Title** (75 characters, limit 80):

```
Show HN: Clean Before Send – find hidden data in files before you send them
```

**URL:**

```
https://cleanbeforesend.com
```

**Text:**

```
Hi HN, I'm [YOUR NAME]. [1–2 sentences about you.]

Clean Before Send looks inside a file for things you didn't mean to send: text that is still there under a black box in a PDF, tracked changes and comments in Word, hidden and "very hidden" sheets in Excel, speaker notes in PowerPoint, GPS in photos, and API keys or ID numbers in any of them. It then offers a clean copy.

Everything runs in your browser. The file is read in a Web Worker and never uploaded. The page is sent with a Content-Security-Policy of connect-src 'self', so the page itself can't send your file to another server, and you can watch the Network tab to check.

Some details:

- PDF: pdf.js gives me the drawing operations for each page. I look for text drawn under a filled rectangle, white or tiny text, text off the page, redaction annotations that were never applied, and earlier versions kept by incremental saves. The clean copy turns each page into an image, which is blunt but leaves no hidden text.
- Office files are zip archives of XML, so these checks are plain rules over the parts: w:del/w:ins, comment parts, state="hidden"/"veryHidden", hidden rows that hold data, external link paths, notes slides.
- Secret and ID detection uses checksums where they exist (Luhn for cards, mod-11 for Australian TFNs, etc.) and asks for a label like "SIN" next to number formats that would otherwise match anything. No AI.
- Findings show only a masked snippet (AKIA…7Q2X), never the full secret.
- Every report ends with "What we did not check". For example, a PETS 2023 paper showed that the spacing of the letters around a correctly removed redaction can still give away the hidden word. I don't test for that.

Real cases that made me build it: Paul Manafort's lawyers filed a PDF in 2019 where the black boxes could be copied out (https://www.npr.org/2019/01/08/683327144/manafort-allegedly-shared-2016-polling-with-associate-linked-to-russian-intellig), and some redactions in the Epstein files released in December 2025 could be undone the same way (https://www.mediaite.com/media/news/doj-redactions-of-some-epstein-files-easily-revealed-with-copy-and-paste/).

It's free with no sign-up. There are no ads or analytics today. I may add ads later to pay for it, only below the report and at the end of the guide pages, never near the file box or the buttons.

What I'd most like to hear: files where it misses something or flags something that isn't there. Please describe the file (format, which app made it) rather than sending it.
```

## Notes for you
- Check before posting that every claim above is still true on the live site (e.g. that you have not added ads or analytics yet).
- Source code: the GitHub repo is public. If you want to link it, add a line: `Source: https://github.com/Khang68951/Clean-Before-Send`. The repo has no license file yet, so do not call it "open source" unless you add one.
- Reply to every question in a plain, friendly way. If someone finds a bug, thank them and say when it will be fixed. Do not argue about votes.
