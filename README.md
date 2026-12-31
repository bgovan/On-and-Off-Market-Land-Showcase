# Florida land showcase

A website that turns a spreadsheet of land deals into a map your client can browse, with **On Market** and **Off Market** buttons. Each property has its parcel outline, its details, a score, and similar development nearby.

It is plain HTML and JavaScript with no build step, so GitHub Pages can host it as is.

## Use it

1. Open the site and choose **Load spreadsheet**, or drop a file anywhere on the page. It reads `.xlsx` and `.csv`.
2. Check the matched columns, then choose **Show these properties**. The list stays in your browser.
3. Choose **Create client file**, pick the columns your client may see, and keep the password.
4. Upload the saved `deals.enc.json` to the `data` folder here. The site then asks for the password.

To load a new spreadsheet after that, add `#manage` to the end of the site address.

> **This repository is public. Never commit the spreadsheet itself.** Only the locked `deals.enc.json` belongs here. Old versions stay in the repository history, so anyone who has an old password can still open the file it matched.

## Spreadsheet columns

Names are matched loosely, so "Asking Price" and "List Price" both work.

| Column | Notes |
| --- | --- |
| Status | On Market or Off Market. Two tabs with those names also work. Unclear rows go under Off Market. |
| Parcel ID and County | The most reliable way to find an outline. Put several IDs in one cell with `;` between them. |
| Latitude and Longitude | Used when there is no parcel ID match. |
| Address, City, ZIP | Used last. |
| Price, Acres, Future Land Use, Zoning, Description, Link | Optional. Every other column appears under Details. |

## Score

Seven factors from 0 to 100, averaged by the weights on the sliders. A factor without data is left out. Starting weights and the 0 and 100 points are in `js/config.js`.

## Where the data comes from

| Data | Source |
| --- | --- |
| Outlines, land use, values, sales, year built | Florida Department of Revenue statewide parcels |
| Traffic counts | Florida Department of Transportation |
| County population and forecast | Florida Office of Economic and Demographic Research, 2025 |
| Flood zones | FEMA National Flood Hazard Layer |
| Address lookup | Esri World Geocoder |
| Map and aerial | OpenStreetMap, Esri |

Looking up a property sends its parcel ID, address or location, and a rough size range, to these services. Prices, notes and other columns are never sent.

Future land use comes from your spreadsheet. If it is missing, the site falls back to the tax roll land use. You can also list county future land use maps in `js/config.js`.

The state parcel service is slow over wide areas. A 3 mile search takes about 30 to 90 seconds the first time and is then remembered until the page is refreshed. A client file keeps the outlines and any scores you opened before saving it.

## Develop

`python3 -m http.server` to run it, `npm test` to test it.
