// Everything you are likely to change lives in this file.
export const CONFIG = {
  title: 'Florida Land Showcase',
  repo: 'https://github.com/bgovan/On-and-Off-Market-Land-Showcase',
  publishedFile: 'data/deals.enc.json',
  sampleFile: 'data/sample.csv',

  services: {
    // Statewide parcels + tax roll, Florida Department of Revenue (refreshed yearly).
    parcels: 'https://services9.arcgis.com/Gh9awoU677aKree0/arcgis/rest/services/Florida_Statewide_Cadastral/FeatureServer/0',
    // FDOT annual average daily traffic by road segment.
    traffic: 'https://services1.arcgis.com/O1JpcwDW8sjYuddV/ArcGIS/rest/services/Annual_Average_Daily_Traffic_TDA/FeatureServer/0',
    // FEMA National Flood Hazard Layer, flood zones.
    flood: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28',
    // Used only when a row has an address that the parcel roll does not recognise.
    geocoder: 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates',
  },

  // Future land use is published county by county; there is no confirmed live statewide
  // service. A FLU column in the spreadsheet always wins. Add county services here.
  fluServices: [
    {
      county: 'Brevard',
      url: 'https://services.arcgis.com/04HiymDgLlsbhaV4/ArcGIS/rest/services/SCTPO_Needs_Charette_Layers/FeatureServer/10',
      field: 'FLU_L2_DESC',
      source: 'UF GeoPlan generalized future land use, 2020',
    },
  ],

  // Search distance for similar developments, in miles.
  radii: [1, 3, 5],
  defaultRadius: 3,

  // Starting weights (0-10). The sliders on the Score tab override these per browser.
  weights: { road: 6, flood: 8, price: 7, localGrowth: 7, regionalGrowth: 5, activity: 5 },

  // What earns 0 and what earns 100 for each factor.
  scale: {
    roadAadt: [500, 40000],       // vehicles a day, log scale
    growthShare: [0, 0.15],       // share of homes built in the last 5 years
    activityCount: [0, 25],       // similar places built in the last 10 years
    priceRatio: [2, 0.5],         // asking $/acre divided by nearby median, log scale
  },
};
