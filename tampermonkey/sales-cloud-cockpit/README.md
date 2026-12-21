# Sales Cloud Cockpit

A button at the bottom right of SAP Sales Cloud shows the display ID of the open record. If you set an environment (DEV, TEST, QA or PROD) in the settings, the button shows it in colour.

There are two versions with separate interfaces:

| Folder | Script to install | Status |
| --- | --- | --- |
| [custom/](custom/) | [sales-cloud-cockpit.js](custom/sales-cloud-cockpit.js) | In development, with its own design |
| [fundamental/](fundamental/) | [sales-cloud-cockpit-fundamental.js](fundamental/sales-cloud-cockpit-fundamental.js) | Kept for reference, built from SAP's CSS components |

Enable only one of them in Tampermonkey; they share settings and history. [Installing a script](../README.md#install-a-script) is described in the main README.

## Functions

Click the button to open the panel:

| Tab | What it contains |
| --- | --- |
| Tools | Last change; links to copy; the record's JSON; field names and hidden fields; a field to open a record by ID |
| History | The last 15 records you opened, without the current one; the records you saved, created or deleted today |
| Settings | Environment, size, question before writes on PROD, visible tools, link patterns, shortcuts |

| Shortcut | Action |
| --- | --- |
| Alt+K | Open or close the panel |
| Alt+Q | Copy the ID of the last quote |
| Alt+I | Copy the object ID |
| Alt+L | Copy the direct link |
| Alt+P | Find the API name of a field |
| Alt+X | Show or hide the API names of all recognised fields; hold the keys to show them only for a moment |
| Ctrl+F | Search in the JSON viewer |
| Esc | Clear the JSON search or close the panel |

**Field names.** Press Alt+P or choose "Field name" in the Tools tab, then click a value on the page. The script looks for that value in the record's JSON and lists the matching fields, e.g. `totalNetAmount.content`; a click copies the name. It recognises amounts, dates and status codes in their displayed form, with English or German formatting. If a value occurs more than once, the field whose name resembles the label on the page comes first. Translated status texts can't be matched to their codes, and values inside a mashup can't be picked.

**All field names at once.** Press Alt+X or choose "All field names" in the Tools tab. Each value on the page that belongs to the open record then carries its API name; a click on a name copies it. "Values" at the top switches to the values as the API delivers them, e.g. `IN_PROCESS` for "In Process". The page stays usable, and the names follow you to the next record until you press Alt+X or Esc. A white label with a question mark means that another field fits just as well. Values without a clear match stay unlabelled.

**Hidden fields.** "Hidden fields" in the Tools tab lists every field that has a value but doesn't appear on the page. The comparison covers what is on the page at that moment, so fields on another tab of the record count as hidden.

**Question before writes on PROD.** If the environment is set to PROD, the script holds back requests that save, create or delete a record until you confirm. The question lists the changed fields with their old and new values. Entries that would be removed are listed as "removed". The answer applies to further requests of the same kind for five seconds, because one click on "Save" can send several. For deleted entries that holds within one record; deleting a whole record always asks again. If you cancel, Sales Cloud sees a failed request. The script doesn't ask for actions such as "Submit", batch requests, changes made inside a mashup or new records of a type it hasn't seen yet, so don't rely on it as the only protection. You can turn it off in the settings.

The header shows the display ID and the object ID in every tab; click one to copy it. The Tools tab shows a separate quote ID only when it differs from the object ID, for example on an account you opened from a quote.

**Changed today.** The second list in the History tab shows the records you saved, created or deleted today in this browser. It recognises the same requests as the question before writes, in every environment.

**Privacy.** Settings and history stay in the browser's local storage. The script reads the page's API responses to detect the open record and sends nothing to other servers.

## Preview without Sales Cloud

In the `tampermonkey` folder, run:

```sh
npm run preview
```

Then open http://localhost:4173/. The page imitates Sales Cloud with made-up records and loads the real script. Reload it after changing the script.

The panel on the left controls the preview:

| Tab | What it does |
| --- | --- |
| Page | Opens a record or the home page, sets the environment, and shows the Cockpit closed or in one of its views, also with an empty history |
| Simulate | Switches situations on and off: failing or slow requests such as "Session expired" or "Edit conflict", and unusual data such as "Huge record". Several can be on at the same time; two that contradict each other replace each other. "Change it as a colleague" edits the open record on the server |
| Details | The settings behind these situations: errors and delays for loading and saving, what a save sends and returns, `fetch` or `XMLHttpRequest`, the kind of record, the version of the Cockpit |

The header shows how many settings differ from normal. They stay on after a reload until you click "Everything normal". "Restore data" undoes all changes to the records. The arrow at the top hides the panel.

## The fundamental version

Its interface uses [fundamental-styles](https://github.com/SAP/fundamental-styles). The logic comes from the custom version at build time, so new functions reach this script only after a new build, and new buttons or views also need changes in `src/ui.js`.

| File | Content |
| --- | --- |
| `src/ui.js` | Interface |
| `src/layout.css` | Positions and spacing |
| `build.mjs` | Puts logic, interface, styles and fonts into one script |
| `sales-cloud-cockpit-fundamental.js` | The result, do not edit |

```sh
cd sales-cloud-cockpit/fundamental
npm install
npm run build
```

The build copies only the CSS rules, theme variables and font glyphs in use, so the script loads nothing from the network.
