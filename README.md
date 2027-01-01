# Florida land showcase

A website that turns a spreadsheet of land deals into a map your client can browse, with **On Market** and **Off Market** buttons. Each property has its parcel outline, its details, a score, and similar development nearby.

It is plain HTML and JavaScript with no build step, so GitHub Pages can host it as is.

## Set up the control panel

1. Turn on GitHub Pages for this repository (Settings, Pages, Deploy from a branch).
2. Open the site and choose **Control panel**.
3. Create a GitHub access key with the link on that page. Limit it to this repository. It needs Contents set to Read and write, and nothing else.
4. Make up an admin password and save it somewhere safe. It cannot be recovered.

Use the same key and password to sign in on another device. The key stays in your browser and is only ever sent to GitHub.

## Send a list to a client

1. Choose **New list from spreadsheet** and check the matched columns.
2. Tick the properties and the columns this client may see, then publish.
3. Choose **Copy client link** and send it. Anyone who has the link can open the list, so send it only to that client.

**Upload new version** replaces the list behind the same link. Properties are recognised by parcel ID, then coordinates, then address, so a client's favorites survive the update.

**Shared favorites** are off until you connect a free Firestore database under **Set up** in the control panel, which has the steps and the rules to paste. Then everyone with a client link sees the same stars with names, and **See stars** shows them to you. The database holds only names and site ids. Each list has its own board, whose address comes from the secret part of the link. Anyone with a link can add or remove stars on that list under any name. If the database is unreachable, stars stay in the browser and are sent later.

Clients move between properties with the arrows at the sides of the map or the arrow keys. Stars are kept in the client's own browser, so they do not follow them to another device and you cannot see them.

**Load spreadsheet** on the map page is a private preview that is never saved to the site.

## How lists are protected

> **This repository is public. Never commit a spreadsheet to it.**

The control panel stores each list as two encrypted files in `data/lists`. One opens only with the key inside the client link. The other holds the full spreadsheet, including hidden columns, and opens only with your admin password. Old encrypted versions stay in the repository history after an update or a delete.

## Spreadsheet columns

Names are matched loosely, so "Asking Price" and "List Price" both work.

| Column | Notes |
| --- | --- |
| Status | On Market or Off Market. Two tabs with those names also work. Unclear rows go under Off Market. |
| Parcel ID and County | The most reliable way to find an outline. Put several IDs in one cell with `;` between them. |
| Latitude and Longitude | Used when there is no parcel ID match. |
| Address, City, ZIP | Used last. |
| Price, Acres, Future Land Use, Zoning, Description, Link | Optional. Every other column appears under Details. |

The template is `data/site-list-template.xlsx`, also linked in the control panel. Its other columns are explained on its **How to use** tab. Market sets the location groups on the side of the site, Highlights is the line on each list row, and Show To Client set to No keeps a row in your panel only. Site ID keeps favorites and scores attached to a row, so never reuse or change one.

## Score

Scores can come measured ahead of time in a workbook tab called **Measured**, which then sets the factors and weights. Keep that tab when you edit the file. An update without it keeps the earlier scores.

Rows without one are scored in the browser: seven factors from 0 to 100, averaged by the weights on the sliders. A factor without data is left out. Starting weights and the 0 and 100 points are in `js/config.js`.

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

The state parcel service is slow over wide areas. A 3 mile search takes about 30 to 90 seconds the first time and is then remembered until the page is refreshed. Tick the speed option when you publish to work this out for your client ahead of time.

## Develop

`python3 -m http.server` to run it, `npm test` to test it.
