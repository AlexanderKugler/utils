# tampermonkey

Userscripts for the browser extension [Tampermonkey](https://www.tampermonkey.net/). Each `.js` file is one script.

| Script | Site | What it does |
| --- | --- | --- |
| [scalable-capital-percent-view.js](scalable-capital-percent-view.js) | Scalable Capital | Shows the change in percent next to the amounts on the Overview and Insights pages |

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

## Tests

```sh
npm test
```

The tests load the script in Node and check its parsing and calculations. The detection on the real site can only be checked in the browser.
