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
| Tools | Links to copy; the record's JSON; the field name finder; a field to open a record by ID |
| History | The last 15 records you opened, without the current one |
| Settings | Environment, size, visible tools, link patterns, shortcuts |

| Shortcut | Action |
| --- | --- |
| Alt+K | Open or close the panel |
| Alt+Q | Copy the ID of the last quote |
| Alt+I | Copy the object ID |
| Alt+L | Copy the direct link |
| Alt+P | Find the API name of a field |
| Ctrl+F | Search in the JSON viewer |
| Esc | Clear the JSON search or close the panel |

**Field names.** Press Alt+P or choose "Field name" in the Tools tab, then click a value on the page. The script looks for that value in the record's JSON and lists the matching fields, e.g. `totalNetAmount.content`; a click copies the name. It recognises amounts, dates and status codes in their displayed form, with English or German formatting. If a value occurs more than once, the field whose name resembles the label on the page comes first. Translated status texts can't be matched to their codes, and values inside a mashup can't be picked.

The header shows the display ID and the object ID in every tab; click one to copy it. The Tools tab shows a separate quote ID only when it differs from the object ID, for example on an account you opened from a quote.

**Privacy.** Settings and history stay in the browser's local storage. The script reads the page's API responses to detect the open record and sends nothing to other servers.

## Preview without Sales Cloud

In the `tampermonkey` folder, run:

```sh
npm run preview
```

Then open http://localhost:4173/. The page imitates Sales Cloud with made-up records and loads the real script. The links at the top open each tab and state and switch between the two versions. Reload the page after changing the script.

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
