---
title: Privacy Policy
---

# Privacy Policy

_Last updated: December 30, 2026_ · [Versão em português](privacidade.md)

Lyceum is a reading app for Windows, Linux and Android developed by Higino Neto ("we"). This policy explains what data Lyceum handles, where it goes and the choices you have.

**In short:** your books, library, notes and reading progress live on your device. Lyceum has no ads, no analytics or tracking, and we never sell your data. Data leaves your device only for the features described below.

## 1. Data stored only on your device

The following stays in Lyceum's local database and folders on your computer or phone, and is never sent to us unless you turn on a sync feature described in section 2:

- your book files, covers and the folders you link;
- library metadata (titles, authors, series, ratings, reading status);
- reading position, highlights, notes and the notebook;
- vocabulary and language-learning progress;
- application logs, which are written locally to help you diagnose problems and are never uploaded.

Uninstalling Lyceum and deleting its application data folder removes this data.

## 2. Optional Lyceum account

You can create an account with your e-mail address, or by signing in with Google or GitHub where that option is available, to use reading statistics, friends and device sync. Account data is stored with [Supabase](https://supabase.com), our hosting provider, and protected so that each user can only access their own records. With an account, Lyceum stores:

- **Account:** e-mail address, nickname and optional profile picture. If you sign in with Google or GitHub, we receive your name, e-mail address and profile picture from that service, and use them only to create your account and sign you in.
- **Reading sessions:** book title, pages, time read, date and category.
- **Library backup:** book metadata (such as title, author, file name and path, size, page count, reading progress, rating and notes), so it can be restored on another installation.
- **Friends:** friend requests and friendships. Accepted friends can see your nickname, profile and reading statistics.
- **Device sync:** books you explicitly send to your other devices and your vocabulary snapshot, kept in a private storage area that only your account can read. Books are removed after they are received, or after 14 days in the queue. If you turn on sending books between your devices, the account also keeps the list of those devices: the name (which you can change), type, system, app version, formats they open, when each was last seen, and the list of its books (title, author, file name, format, size, page count and date), so that you can bring them from another device. The switch that shows your books to your other devices, in the device settings, turns that list off and deletes it from the account. Signing out, turning the feature off or choosing "Forget" removes a device and its list of books.

## 3. Google services (optional)

Some features let you connect a Google account. They are off until you sign in to them, and you can disconnect at any time in Lyceum's settings or at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

- **Send to Kindle by e-mail** uses the `gmail.send` scope only to send the book you choose to the Kindle address you enter. Lyceum does not read, list or delete your e-mails.
- **Google Drive** uses only the `drive.file` scope. Lyceum sees just the files you pick in Google's own file picker, which it can download into your library, and the backup folder it creates to save and restore your Lyceum library. It cannot see or change anything else in your Drive.

**Storage and protection.** The access tokens for these two features and the address of the connected account are stored only on your device. The tokens are encrypted with your operating system's secure storage; when it is not available, they are kept in memory only until you close Lyceum. All communication with Google uses HTTPS.

**Sharing.** Files and e-mails go directly between your device and Google; they are not sent to Lyceum's servers. We do not sell or share Google user data with anyone, and we do not use it for any other purpose, including advertising or training AI models.

**Retention and deletion.** Lyceum keeps the access token until you disconnect. Disconnecting deletes the token from your device and revokes Lyceum's access at Google. Books you downloaded stay in your library, and the backup folder stays in your Drive, until you delete them. Signing in to a Lyceum account with Google is covered by section 2, and that data is deleted with your account, as described in section 5.

Lyceum's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## 4. Other online services

Lyceum contacts these services only when you use the related feature:

| Feature | Service | Data sent |
| --- | --- | --- |
| Metadata and cover search | Open Library, Google Books, Apple Books, Library of Congress, Bibliothèque nationale de France, Deutsche Nationalbibliothek, Internet Archive, Wikidata, BrasilAPI | Title, author or ISBN you search for, and the ISBN of the book |
| Translation (Google Translate panel, on by default) | Google Translate | The word or sentence being translated |
| Online translation (if selected) | MyMemory (Translated) | The word or sentence being translated |
| English dictionary lookup | dictionaryapi.dev | The word looked up |
| Dictionary downloads | FreeDict, GitHub | A download request; no personal data |
| Web reader | The website you open | A normal web request to that site |
| Update checks | GitHub | A request for the latest release |

These services have their own privacy policies.

## 5. Your choices and rights

- You can use the library, reader, converter and Kindle transfer without an account.
- You can delete your account and all data stored with it in the Android app, on the account screen. You can also ask us to delete it, or request a copy of your data: e-mail **higino.dev@gmail.com** from the address used for the account. We process requests within 30 days.
- You can remove a Google connection at any time, as described in section 3.

## 6. Security

Connections to our servers use HTTPS. Database access is restricted per user. Report security issues as described in our [security policy](https://github.com/Higino-Neto/Lyceum/blob/main/SECURITY.md).

## 7. Children

Lyceum is not directed at children under 13, and we do not knowingly collect their personal data.

## 8. Changes

We will update this page when Lyceum's data practices change, and note significant changes in the app's release notes.

## Contact

Higino Neto · **higino.dev@gmail.com** · [github.com/Higino-Neto/Lyceum](https://github.com/Higino-Neto/Lyceum)
