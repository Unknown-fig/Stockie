'use strict';

/**
 * NSE F&O universe. Yahoo Finance symbols get a ".NS" suffix at runtime.
 * Format: [symbol, display name, sector]
 *
 * The list is intentionally a superset: at boot the provider drops symbols that
 * do not resolve, so a delisting or a symbol rename never breaks the board.
 */
const STOCKS = [
  // Banks
  ['HDFCBANK', 'HDFC BANK', 'BANK'],
  ['ICICIBANK', 'ICICI BANK', 'BANK'],
  ['SBIN', 'SBI', 'BANK'],
  ['KOTAKBANK', 'KOTAK BANK', 'BANK'],
  ['AXISBANK', 'AXIS BANK', 'BANK'],
  ['INDUSINDBK', 'INDUSIND', 'BANK'],
  ['FEDERALBNK', 'FEDERALBNK', 'BANK'],
  ['IDFCFIRSTB', 'IDFC FIRST', 'BANK'],
  ['AUBANK', 'AU BANK', 'BANK'],
  ['BANDHANBNK', 'BANDHANBNK', 'BANK'],
  ['RBLBANK', 'RBL BANK', 'BANK'],
  ['YESBANK', 'YES BANK', 'BANK'],

  // PSU banks
  ['BANKBARODA', 'BANK BARODA', 'PSU BANK'],
  ['PNB', 'PNB', 'PSU BANK'],
  ['CANBK', 'CANARA BANK', 'PSU BANK'],
  ['UNIONBANK', 'UNION BANK', 'PSU BANK'],
  ['INDIANB', 'INDIAN BANK', 'PSU BANK'],
  ['BANKINDIA', 'BANK OF INDIA', 'PSU BANK'],
  ['MAHABANK', 'MAHABANK', 'PSU BANK'],

  // NBFC / lending
  ['BAJFINANCE', 'BAJAJ FIN', 'NBFC'],
  ['BAJAJFINSV', 'BAJAJ FINSV', 'NBFC'],
  ['CHOLAFIN', 'CHOLA FIN', 'NBFC'],
  ['SHRIRAMFIN', 'SHRIRAM FIN', 'NBFC'],
  ['MUTHOOTFIN', 'MUTHOOT', 'NBFC'],
  ['MANAPPURAM', 'MANAPPURAM', 'NBFC'],
  ['LICHSGFIN', 'LIC HOUSING', 'NBFC'],
  ['PFC', 'PFC', 'NBFC'],
  ['RECLTD', 'REC', 'NBFC'],
  ['IRFC', 'IRFC', 'NBFC'],
  ['M&MFIN', 'M&M FIN', 'NBFC'],
  ['ABCAPITAL', 'ABCAP', 'NBFC'],
  ['IIFL', 'IIFL', 'NBFC'],
  ['POONAWALLA', 'POONAWALLA', 'NBFC'],
  ['JIOFIN', 'JIO FIN', 'NBFC'],
  ['PNBHOUSING', 'PNBHOUSING', 'NBFC'],
  ['AAVAS', 'AAVAS', 'NBFC'],
  ['IREDA', 'IREDA', 'NBFC'],

  // IT
  ['TCS', 'TCS', 'IT'],
  ['INFY', 'INFY', 'IT'],
  ['WIPRO', 'WIPRO', 'IT'],
  ['HCLTECH', 'HCLTECH', 'IT'],
  ['TECHM', 'TECHM', 'IT'],
  ['LTIM', 'LTIM', 'IT'],
  ['LTTS', 'LTTS', 'IT'],
  ['MPHASIS', 'MPHASIS', 'IT'],
  ['COFORGE', 'COFORGE', 'IT'],
  ['PERSISTENT', 'PERSISTENT', 'IT'],
  ['OFSS', 'OFSS', 'IT'],
  ['TATAELXSI', 'TATA ELXSI', 'IT'],
  ['KPITTECH', 'KPITTECH', 'IT'],
  ['CYIENT', 'CYIENT', 'IT'],
  ['BSOFT', 'BSOFT', 'IT'],

  // Auto
  ['MARUTI', 'MARUTI', 'AUTO'],
  ['M&M', 'M&M', 'AUTO'],
  ['TATAMOTORS', 'TATA MOTORS', 'AUTO'],
  ['TMPV', 'TATA MOTORS PV', 'AUTO'],
  ['BAJAJ-AUTO', 'BAJAJ AUTO', 'AUTO'],
  ['EICHERMOT', 'EICHER', 'AUTO'],
  ['HEROMOTOCO', 'HERO MOTO', 'AUTO'],
  ['TVSMOTOR', 'TVS MOTOR', 'AUTO'],
  ['ASHOKLEY', 'ASHOK LEYLAND', 'AUTO'],
  ['BHARATFORG', 'BHARAT FORG', 'AUTO'],
  ['BOSCHLTD', 'BOSCH', 'AUTO'],
  ['MOTHERSON', 'MOTHERSON', 'AUTO'],
  ['BALKRISIND', 'BALKRISIND', 'AUTO'],
  ['MRF', 'MRF', 'AUTO'],
  ['APOLLOTYRE', 'APOLLO TYRE', 'AUTO'],
  ['EXIDEIND', 'EXIDE', 'AUTO'],
  ['SONACOMS', 'SONA COMS', 'AUTO'],
  ['UNOMINDA', 'UNOMINDA', 'AUTO'],

  // Pharma / healthcare
  ['SUNPHARMA', 'SUN PHARMA', 'PHARMA'],
  ['DRREDDY', 'DR REDDY', 'PHARMA'],
  ['CIPLA', 'CIPLA', 'PHARMA'],
  ['DIVISLAB', 'DIVIS LAB', 'PHARMA'],
  ['LUPIN', 'LUPIN', 'PHARMA'],
  ['AUROPHARMA', 'AUROBINDO', 'PHARMA'],
  ['BIOCON', 'BIOCON', 'PHARMA'],
  ['ALKEM', 'ALKEM', 'PHARMA'],
  ['TORNTPHARM', 'TORNTPHARM', 'PHARMA'],
  ['ZYDUSLIFE', 'ZYDUS LIFE', 'PHARMA'],
  ['GLENMARK', 'GLENMARK', 'PHARMA'],
  ['LAURUSLABS', 'LAURUS LABS', 'PHARMA'],
  ['GRANULES', 'GRANULES', 'PHARMA'],
  ['IPCALAB', 'IPCA LABS', 'PHARMA'],
  ['ABBOTINDIA', 'ABBOTT', 'PHARMA'],
  ['MANKIND', 'MANKIND', 'PHARMA'],
  ['MAXHEALTH', 'MAX HEALTH', 'PHARMA'],
  ['FORTIS', 'FORTIS', 'PHARMA'],
  ['AJANTPHARM', 'AJANTA PHARMA', 'PHARMA'],

  // FMCG
  ['HINDUNILVR', 'HUL', 'FMCG'],
  ['ITC', 'ITC', 'FMCG'],
  ['NESTLEIND', 'NESTLE', 'FMCG'],
  ['BRITANNIA', 'BRITANNIA', 'FMCG'],
  ['DABUR', 'DABUR', 'FMCG'],
  ['MARICO', 'MARICO', 'FMCG'],
  ['GODREJCP', 'GODREJ CP', 'FMCG'],
  ['COLPAL', 'COLGATE', 'FMCG'],
  ['TATACONSUM', 'TATA CONSUMER', 'FMCG'],
  ['UBL', 'UBL', 'FMCG'],
  ['VBL', 'VARUN BEV', 'FMCG'],
  ['PATANJALI', 'PATANJALI', 'FMCG'],
  ['BALRAMCHIN', 'BALRAMPUR', 'FMCG'],

  // Metals
  ['TATASTEEL', 'TATA STEEL', 'METAL'],
  ['JSWSTEEL', 'JSW STEEL', 'METAL'],
  ['HINDALCO', 'HINDALCO', 'METAL'],
  ['VEDL', 'VEDANTA', 'METAL'],
  ['SAIL', 'SAIL', 'METAL'],
  ['NMDC', 'NMDC', 'METAL'],
  ['JINDALSTEL', 'JINDAL STEEL', 'METAL'],
  ['NATIONALUM', 'NALCO', 'METAL'],
  ['APLAPOLLO', 'APL APOLLO', 'METAL'],
  ['HINDZINC', 'HINDZINC', 'METAL'],
  ['HINDCOPPER', 'HINDCOPPER', 'METAL'],
  ['JSL', 'JINDAL STAINLESS', 'METAL'],
  ['WELCORP', 'WELCORP', 'METAL'],

  // Energy
  ['RELIANCE', 'RELIANCE', 'OIL & GAS'],
  ['ONGC', 'ONGC', 'OIL & GAS'],
  ['IOC', 'IOC', 'OIL & GAS'],
  ['BPCL', 'BPCL', 'OIL & GAS'],
  ['HPCL', 'HPCL', 'OIL & GAS'],
  ['GAIL', 'GAIL', 'OIL & GAS'],
  ['PETRONET', 'PETRONET', 'OIL & GAS'],
  ['OIL', 'OIL INDIA', 'OIL & GAS'],
  ['MGL', 'MGL', 'OIL & GAS'],
  ['IGL', 'IGL', 'OIL & GAS'],
  ['GUJGASLTD', 'GUJARAT GAS', 'OIL & GAS'],
  ['ATGL', 'ADANI TOTAL GAS', 'OIL & GAS'],

  // Power
  ['NTPC', 'NTPC', 'POWER'],
  ['POWERGRID', 'POWERGRID', 'POWER'],
  ['TATAPOWER', 'TATA POWER', 'POWER'],
  ['ADANIPOWER', 'ADANIPOWER', 'POWER'],
  ['JSWENERGY', 'JSW ENERGY', 'POWER'],
  ['NHPC', 'NHPC', 'POWER'],
  ['SJVN', 'SJVN', 'POWER'],
  ['TORNTPOWER', 'TORNT POWER', 'POWER'],
  ['CESC', 'CESC', 'POWER'],
  ['ADANIGREEN', 'ADANI GREEN', 'POWER'],

  // Cement
  ['ULTRACEMCO', 'ULTRACEMCO', 'CEMENT'],
  ['SHREECEM', 'SHREE CEMENT', 'CEMENT'],
  ['AMBUJACEM', 'AMBUJA', 'CEMENT'],
  ['ACC', 'ACC', 'CEMENT'],
  ['DALBHARAT', 'DALBHARAT', 'CEMENT'],
  ['GRASIM', 'GRASIM', 'CEMENT'],
  ['JKCEMENT', 'JK CEMENT', 'CEMENT'],
  ['RAMCOCEM', 'RAMCO CEM', 'CEMENT'],
  ['INDIACEM', 'INDIA CEM', 'CEMENT'],

  // Capital goods / industrials
  ['LT', 'L&T', 'CAP GOODS'],
  ['SIEMENS', 'SIEMENS', 'CAP GOODS'],
  ['ABB', 'ABB', 'CAP GOODS'],
  ['BHEL', 'BHEL', 'CAP GOODS'],
  ['CUMMINSIND', 'CUMMINS', 'CAP GOODS'],
  ['THERMAX', 'THERMAX', 'CAP GOODS'],
  ['KAYNES', 'KAYNES', 'CAP GOODS'],
  ['DIXON', 'DIXON', 'CAP GOODS'],
  ['POLYCAB', 'POLYCAB', 'CAP GOODS'],
  ['HAVELLS', 'HAVELLS', 'CAP GOODS'],
  ['VOLTAS', 'VOLTAS', 'CAP GOODS'],
  ['CROMPTON', 'CROMPTON', 'CAP GOODS'],
  ['ASTRAL', 'ASTRAL', 'CAP GOODS'],
  ['SUPREMEIND', 'SUPREMEIND', 'CAP GOODS'],
  ['GRINDWELL', 'GRINDWELL', 'CAP GOODS'],
  ['SOLARINDS', 'SOLAR INDS', 'CAP GOODS'],
  ['SCHAEFFLER', 'SCHAEFFLER', 'CAP GOODS'],
  ['HONAUT', 'HONEYWELL', 'CAP GOODS'],
  ['BLUESTARCO', 'BLUESTARCO', 'CAP GOODS'],

  // Defence
  ['BEL', 'BEL', 'DEFENCE'],
  ['HAL', 'HAL', 'DEFENCE'],
  ['BDL', 'BDL', 'DEFENCE'],
  ['MAZDOCK', 'MAZAGON', 'DEFENCE'],
  ['COCHINSHIP', 'COCHIN SHIP', 'DEFENCE'],
  ['DATAPATTNS', 'DATA PATTERNS', 'DEFENCE'],

  // Realty
  ['DLF', 'DLF', 'REALTY'],
  ['GODREJPROP', 'GODREJ PROP', 'REALTY'],
  ['OBEROIRLTY', 'OBEROI', 'REALTY'],
  ['PRESTIGE', 'PRESTIGE', 'REALTY'],
  ['LODHA', 'LODHA', 'REALTY'],
  ['PHOENIXLTD', 'PHOENIX', 'REALTY'],
  ['BRIGADE', 'BRIGADE', 'REALTY'],
  ['SOBHA', 'SOBHA', 'REALTY'],

  // Consumer
  ['TITAN', 'TITAN', 'CONSUMER'],
  ['ASIANPAINT', 'ASIAN PAINT', 'CONSUMER'],
  ['BERGEPAINT', 'BERGER', 'CONSUMER'],
  ['PIDILITIND', 'PIDILITE', 'CONSUMER'],
  ['PAGEIND', 'PAGE IND', 'CONSUMER'],
  ['TRENT', 'TRENT', 'CONSUMER'],
  ['DMART', 'DMART', 'CONSUMER'],
  ['ABFRL', 'ABFRL', 'CONSUMER'],
  ['JUBLFOOD', 'JUBLFOOD', 'CONSUMER'],
  ['DEVYANI', 'DEVYANI', 'CONSUMER'],
  ['NYKAA', 'NYKAA', 'CONSUMER'],

  // Telecom
  ['BHARTIARTL', 'BHARTI AIRTEL', 'TELECOM'],
  ['IDEA', 'IDEA', 'TELECOM'],
  ['INDUSTOWER', 'INDUS TOWER', 'TELECOM'],
  ['TATACOMM', 'TATA COMM', 'TELECOM'],
  ['HFCL', 'HFCL', 'TELECOM'],

  // Financial services / capital markets
  ['HDFCLIFE', 'HDFC LIFE', 'INSURANCE'],
  ['SBILIFE', 'SBI LIFE', 'INSURANCE'],
  ['ICICIPRULI', 'ICICI PRU', 'INSURANCE'],
  ['LICI', 'LIC', 'INSURANCE'],
  ['HDFCAMC', 'HDFC AMC', 'CAP MKTS'],
  ['ANGELONE', 'ANGEL ONE', 'CAP MKTS'],
  ['BSE', 'BSE', 'CAP MKTS'],
  ['CDSL', 'CDSL', 'CAP MKTS'],
  ['MCX', 'MCX', 'CAP MKTS'],
  ['PAYTM', 'PAYTM', 'NEW-AGE'],
  ['POLICYBZR', 'POLICYBAZAAR', 'NEW-AGE'],
  ['NUVAMA', 'NUVAMA', 'CAP MKTS'],
  ['360ONE', '360 ONE', 'CAP MKTS'],

  // Chemicals
  ['SRF', 'SRF', 'CHEMICALS'],
  ['PIIND', 'PI INDUSTRIES', 'CHEMICALS'],
  ['DEEPAKNTR', 'DEEPAK NITRITE', 'CHEMICALS'],
  ['UPL', 'UPL', 'CHEMICALS'],
  ['TATACHEM', 'TATA CHEM', 'CHEMICALS'],
  ['NAVINFLUOR', 'NAVIN FLUOR', 'CHEMICALS'],
  ['AARTIIND', 'AARTI INDS', 'CHEMICALS'],
  ['ATUL', 'ATUL', 'CHEMICALS'],
  ['COROMANDEL', 'COROMANDEL', 'CHEMICALS'],
  ['CHAMBLFERT', 'CHAMBAL FERT', 'CHEMICALS'],
  ['GNFC', 'GNFC', 'CHEMICALS'],
  ['DEEPAKFERT', 'DEEPAK FERT', 'CHEMICALS'],

  // Infrastructure / logistics
  ['ADANIPORTS', 'ADANI PORTS', 'INFRA'],
  ['ADANIENT', 'ADANI ENT', 'INFRA'],
  ['CONCOR', 'CONCOR', 'INFRA'],
  ['IRB', 'IRB INFRA', 'INFRA'],
  ['GMRAIRPORT', 'GMR AIRPORTS', 'INFRA'],
  ['RVNL', 'RVNL', 'INFRA'],
  ['IRCON', 'IRCON', 'INFRA'],
  ['KEC', 'KEC', 'INFRA'],
  ['DELHIVERY', 'DELHIVERY', 'INFRA'],

  // Hotels / aviation
  ['INDHOTEL', 'INDIAN HOTELS', 'CONSUMER'],
  ['INDIGO', 'INDIGO', 'INFRA'],
  ['SPICEJET', 'SPICEJET', 'INFRA'],
  ['EIHOTEL', 'EIH HOTELS', 'CONSUMER'],

  // Media / new age
  ['ZEEL', 'ZEEL', 'MEDIA'],
  ['SUNTV', 'SUN TV', 'MEDIA'],
  ['PVRINOX', 'PVR INOX', 'MEDIA'],
  ['NAZARA', 'NAZARA', 'MEDIA'],
  ['ETERNAL', 'ETERNAL', 'NEW-AGE'],
  ['SWIGGY', 'SWIGGY', 'NEW-AGE'],
  ['NAUKRI', 'NAUKRI', 'NEW-AGE'],
  ['IRCTC', 'IRCTC', 'NEW-AGE'],
];

// De-duplicate (TMPV/TATAMOTORS and the like can coexist) and freeze.
const seen = new Set();
const UNIVERSE = STOCKS.filter(([symbol]) => {
  if (seen.has(symbol)) return false;
  seen.add(symbol);
  return true;
}).map(([symbol, name, sector]) => ({ symbol, name, sector, yahoo: symbol + '.NS' }));

module.exports = { UNIVERSE };
