# tampermonkey

Userscripts for the browser extension [Tampermonkey](https://www.tampermonkey.net/). Each `.js` file in this folder is one script; the Sales Cloud Cockpit has a folder of its own.

| Script | Site | What it does |
| --- | --- | --- |
| [scalable-capital-percent-view.js](scalable-capital-percent-view.js) | Scalable Capital | Shows the change in percent next to the amounts on the Overview and Insights pages |
| [jira-ticket-notes.js](jira-ticket-notes.js) | Jira Cloud | Private notes per ticket, in a panel on the ticket page |
| [sales-cloud-cockpit/](sales-cloud-cockpit/README.md) | SAP Sales Cloud | Copies IDs and links of the open record, shows its JSON |

## Install a script

1. Install Tampermonkey for your browser (Chrome, Firefox, Edge or Safari).
2. Open the Tampermonkey dashboard, click **+** (new script), replace the template with the content of the `.js` file and save with Cmd/Ctrl+S.
3. Reload the site.

To update a script, paste the new version over the old one in the same way. The `@version` line in the header shows which version is installed.

## Scalable Capital Percent View

Scalable Capital shows how much the portfolio changed in euros, but not in percent. The script adds the percentage next to the amount, in the same colour (Scalable's teal or salmon):

```
-805,80 €   -2,79 %
```

| Page | Where the percentage appears |
| --- | --- |
| Overview ("Überblick") | Next to the change below the portfolio value |
| Insights | Next to the total return ("Gesamtrendite"), for the selected period |

The percentage is the change relative to the value at the start of the period:

```
percent = change / (portfolio value − change)
```

The Insights page doesn't show the portfolio value, so the script uses the value it remembered from the Overview page. Open the Overview page once before the Insights page; until then it shows "(Überblick-Seite einmal öffnen)". The value is updated each time you open the Overview page.

**Limits.** Deposits and withdrawals inside the selected period distort the percentage, except for 1T and MAX. The portfolio value is read without cents, which shifts the result by at most *percent × 1 € / start value*; at 10.000 € and +5 % that is about 0,0005 percentage points.

**Privacy.** The script makes no network requests. The only thing it stores is the portfolio value, in Tampermonkey's storage in your browser.

**How it finds the numbers.** It reads the page's text, not its CSS classes: the largest number with a "€" next to it is the portfolio value, the amount right below it is the change, and on Insights the amount below the "Gesamtrendite | Portfoliowert" switch is the total return. This keeps working when Scalable renames its classes, but a new page layout can break it.

## Jira Ticket Notes

A "Notizen" button sits at the bottom right of every Jira page. On a ticket it opens a panel with a text field and a todo list for that ticket; everything is saved on its own. The panel follows Jira's light or dark theme. Its bottom line lists the shortcuts, written the way your system names them.

| Mac | Windows | Action |
| --- | --- | --- |
| ⌃⌥N (Ctrl+Option+N) | Alt+N | Open or close the panel |
| ⌘↵ | Strg+Enter | In the text: new line with the time, e.g. `21.12. 09:14 – ` |
| ⌘⇧↵ | Strg+Umschalt+Enter | Jump to "new todo" |
| ↵ | Enter | In "new todo": add it and stay for the next one |
| Esc | Esc | Close the panel |

On a Mac the panel key needs Ctrl as well, because Option+N alone types `~` on a German keyboard.

**Todos.** Tick the box when a todo is done; it is crossed out and moves down. Click a todo's text to change it; the × or Backspace on an empty todo removes it. The button shows how many are open, e.g. "2 offen". Notes from before version 1.4 kept todos as `[ ]` lines in the text; those lines move into the list by themselves.

**Cockpit.** Lists every ticket that has a note, newest first, with its title, open todos and first line. Search covers key, title, text and todos; "Nur mit offenen Todos" hides the rest. A click on a row shows its whole note and todos right there; a second click folds it up again. Only the blue ticket key opens the ticket.

"Kopieren" puts the text and the todos on the clipboard, e.g. to paste them as a Jira comment.

The ticket is read from the URL, so it works on the ticket page, for tickets opened on a board or backlog, in the issue list and in service desk queues. While you type in the panel, Jira's own shortcuts are off.

If a note is changed in another tab, an open panel shows the new version, unless you are typing in it right then; in that case your version is saved.

**Where it runs.** On `*.atlassian.net`, except Confluence (`/wiki`). For a Jira on your own domain, add a line like `// @match https://jira.example.com/*` to the header.

**Privacy.** The notes never go to Jira or anywhere else; they live in Tampermonkey's storage in this browser and are gone if you remove the script or Tampermonkey. Tampermonkey's own backup (Dashboard → Utilities) includes them. Notes are per browser, not synced between computers.

## Sales Cloud Cockpit

Has its own folder and [README](sales-cloud-cockpit/README.md), with functions, shortcuts and a preview that works without Sales Cloud.

## Tests

```sh
npm test
```

The tests load the scripts in Node and check their parsing and calculations. The detection on the real site can only be checked in the browser.
