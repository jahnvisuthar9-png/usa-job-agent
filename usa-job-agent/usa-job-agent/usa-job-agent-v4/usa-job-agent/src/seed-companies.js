'use strict';
// Starter list of US employers and their official job boards, grouped by ATS.
// [name, ats, token, industry]. Boards that don't respond are marked "invalid"
// automatically and skipped. ats='discover' entries (token = website domain) are
// queued for automatic career-page discovery, a batch per daily run.

const FIN = 'Fintech & Financial Services';
const SAAS = 'Software & SaaS';
const AI = 'AI & Data';
const HC = 'Healthcare & Biotech';
const ECOM = 'E-commerce & Retail';
const MEDIA = 'Media & Entertainment';
const SEC = 'Cybersecurity';
const AUTO = 'Automotive & Mobility';
const AERO = 'Aerospace & Defense';
const CRYPTO = 'Crypto & Web3';
const GAME = 'Gaming';
const EDU = 'Education & EdTech';
const LOG = 'Logistics & Supply Chain';
const RE = 'Real Estate & Construction';
const TRAVEL = 'Travel & Hospitality';
const TEL = 'Telecommunications';
const MFG = 'Manufacturing & Industrial';
const ENERGY = 'Energy & Climate';
const CONS = 'Consulting & Professional Services';

const greenhouse = [
  ['Airbnb', 'airbnb', TRAVEL], ['Stripe', 'stripe', FIN], ['Databricks', 'databricks', AI], ['Robinhood', 'robinhood', FIN],
  ['Coinbase', 'coinbase', CRYPTO], ['Discord', 'discord', MEDIA], ['Figma', 'figma', SAAS], ['GitLab', 'gitlab', SAAS],
  ['Cloudflare', 'cloudflare', SEC], ['Datadog', 'datadog', SAAS], ['Lyft', 'lyft', AUTO], ['Pinterest', 'pinterest', MEDIA],
  ['Reddit', 'reddit', MEDIA], ['Dropbox', 'dropbox', SAAS], ['Instacart', 'instacart', ECOM], ['Affirm', 'affirm', FIN],
  ['Brex', 'brex', FIN], ['Gusto', 'gusto', SAAS], ['Asana', 'asana', SAAS], ['Twilio', 'twilio', SAAS], ['Okta', 'okta', SEC],
  ['Squarespace', 'squarespace', SAAS], ['Duolingo', 'duolingo', EDU], ['Elastic', 'elastic', SAAS], ['MongoDB', 'mongodb', SAAS],
  ['Samsara', 'samsara', SAAS], ['Toast', 'toast', SAAS], ['Chime', 'chime', FIN], ['Anthropic', 'anthropic', AI],
  ['Scale AI', 'scaleai', AI], ['Airtable', 'airtable', SAAS], ['Vercel', 'vercel', SAAS], ['Webflow', 'webflow', SAAS],
  ['Carvana', 'carvana', AUTO], ['Peloton', 'peloton', ECOM], ['Roblox', 'roblox', GAME], ['SoFi', 'sofi', FIN],
  ['Flexport', 'flexport', LOG], ['Grammarly', 'grammarly', AI], ['HubSpot', 'hubspot', SAAS], ['Zscaler', 'zscaler', SEC],
  ['Nuro', 'nuro', AUTO], ['SpaceX', 'spacex', AERO], ['Waymo', 'waymo', AUTO], ['Anduril', 'andurilindustries', AERO],
  ['Etsy', 'etsy', ECOM], ['Twitch', 'twitch', MEDIA], ['PagerDuty', 'pagerduty', SAAS], ['New Relic', 'newrelic', SAAS],
  ['Nextdoor', 'nextdoor', MEDIA], ['Thumbtack', 'thumbtack', ECOM], ['Faire', 'faire', ECOM], ['Wealthfront', 'wealthfront', FIN],
  ['Marqeta', 'marqeta', FIN], ['Checkr', 'checkr', SAAS], ['Lattice', 'lattice', SAAS], ['Benchling', 'benchling', HC],
  ['Zocdoc', 'zocdoc', HC], ['Headspace', 'headspace', HC], ['Oscar Health', 'oscar', HC], ['Betterment', 'betterment', FIN],
  ['Justworks', 'justworks', SAAS], ['Fivetran', 'fivetran', AI], ['dbt Labs', 'dbtlabsinc', AI], ['Sentry', 'sentry', SAAS],
  ['Postman', 'postman', SAAS], ['Grafana Labs', 'grafanalabs', SAAS], ['Cockroach Labs', 'cockroachlabs', SAAS],
  ['Netlify', 'netlify', SAAS], ['LaunchDarkly', 'launchdarkly', SAAS], ['Amplitude', 'amplitude', SAAS], ['Mixpanel', 'mixpanel', SAAS],
  ['Braze', 'braze', SAAS], ['Opendoor', 'opendoor', RE], ['Gemini', 'gemini', CRYPTO], ['Chainalysis', 'chainalysisinc', CRYPTO],
  ['Relativity Space', 'relativity', AERO], ['Epic Games', 'epicgames', GAME], ['Riot Games', 'riotgames', GAME],
  ['Niantic', 'niantic', GAME], ['Tempus', 'tempus', HC], ['Verily', 'verily', HC], ['Calm', 'calm', HC],
  ['Hims & Hers', 'himshers', HC], ['Ro', 'ro', HC], ['Lemonade', 'lemonade', FIN], ['Root Insurance', 'rootinc', FIN],
  ['Bilt Rewards', 'bilt', FIN], ['Plaid', 'plaid', FIN], ['Rubrik', 'rubrik', SEC], ['SentinelOne', 'sentinelone', SEC],
  ['CrowdStrike', 'crowdstrike', SEC], ['Abnormal Security', 'abnormalsecurity', SEC], ['Snyk', 'snyk', SEC],
  ['Wiz', 'wizinc', SEC], ['Tanium', 'tanium', SEC], ['Arctic Wolf', 'arcticwolf', SEC], ['Axon', 'axon', AERO],
  ['Celonis', 'celonis', SAAS], ['Glean', 'gleanwork', AI], ['Hugging Face', 'huggingface', AI], ['Weights & Biases', 'wandb', AI],
  ['Snorkel AI', 'snorkelai', AI], ['Runway', 'runwayml', AI], ['Character.AI', 'characterai', AI], ['xAI', 'xai', AI],
  ['Mistral AI', 'mistral', AI], ['Applied Intuition', 'appliedintuition', AUTO], ['Rivian', 'rivian', AUTO],
  ['Lucid Motors', 'lucidmotors', AUTO], ['Joby Aviation', 'jobyaviation', AERO], ['Zipline', 'flyzipline', LOG],
  ['Coursera', 'coursera', EDU], ['Chegg', 'chegg', EDU], ['Udemy', 'udemy', EDU], ['Khan Academy', 'khanacademy', EDU],
  ['The New York Times', 'thenewyorktimes', MEDIA], ['Vox Media', 'voxmedia', MEDIA], ['BuzzFeed', 'buzzfeed', MEDIA],
  ['Warby Parker', 'warbyparker', ECOM], ['Glossier', 'glossier', ECOM], ['Allbirds', 'allbirds', ECOM], ['Chewy', 'chewy', ECOM],
  ['Wayfair', 'wayfair', ECOM], ['Poshmark', 'poshmark', ECOM], ['StockX', 'stockx', ECOM], ['GoodRx', 'goodrx', HC],
  ['Nerdwallet', 'nerdwallet', FIN], ['Credit Karma', 'creditkarma', FIN], ['Navan', 'tripactions', TRAVEL],
  ['Hopper', 'hopper', TRAVEL], ['Sweetgreen', 'sweetgreen', TRAVEL], ['Procore', 'procoretechnologies', RE],
  ['Zillow', 'zillow', RE], ['Redfin', 'redfin', RE], ['Compass', 'urbancompass', RE], ['Convoy', 'convoy', LOG],
  ['Samsung Research America', 'samsungresearchamerica', TEL], ['Arista Networks', 'aristanetworks', TEL],
  ['Palo Alto Networks', 'paloaltonetworks', SEC], ['Unity', 'unity3d', GAME], ['Dataiku', 'dataiku', AI],
  ['Alation', 'alation', AI], ['Starburst', 'starburst', AI], ['Hex', 'hextechnologies', AI], ['Cerebras', 'cerebrassystems', AI],
  ['SambaNova', 'sambanovasystems', AI], ['Lambda', 'lambda', AI], ['CoreWeave', 'coreweave', AI], ['Crusoe', 'crusoe', ENERGY],
  ['Commonwealth Fusion', 'cfsenergy', ENERGY], ['Arcadia', 'arcadia', ENERGY], ['Sunrun', 'sunrun', ENERGY],
];

const lever = [
  ['Palantir', 'palantir', AI], ['Spotify', 'spotify', MEDIA], ['Shield AI', 'shieldai', AERO], ['Zoox', 'zoox', AUTO],
  ['Attentive', 'attentive', SAAS], ['Outreach', 'outreach', SAAS], ['Mux', 'mux', SAAS], ['Eventbrite', 'eventbrite', MEDIA],
  ['Netflix', 'netflix', MEDIA], ['Atlassian', 'atlassian', SAAS], ['Kong', 'kong', SAAS], ['Whoop', 'whoop', HC],
  ['Included Health', 'includedhealth', HC], ['Aledade', 'aledade', HC], ['Saronic', 'saronic', AERO],
  ['Anyscale', 'anyscale', AI], ['Mistral', 'mistral', AI], ['Wealthsimple', 'wealthsimple', FIN], ['Upgrade', 'upgrade', FIN],
];

const ashby = [
  ['OpenAI', 'openai', AI], ['Notion', 'notion', SAAS], ['Ramp', 'ramp', FIN], ['Linear', 'linear', SAAS],
  ['Supabase', 'supabase', SAAS], ['Replit', 'replit', AI], ['Cursor (Anysphere)', 'cursor', AI], ['Deel', 'deel', SAAS],
  ['Perplexity', 'perplexity', AI], ['Mercury', 'mercury', FIN], ['Retool', 'retool', SAAS], ['Vanta', 'vanta', SEC],
  ['PostHog', 'posthog', SAAS], ['Modal', 'modal', AI], ['Cohere', 'cohere', AI], ['ElevenLabs', 'elevenlabs', AI],
  ['Harvey', 'harvey', AI], ['Rippling', 'rippling', SAAS], ['Plaid', 'plaid', FIN], ['Confluent', 'confluent', SAAS],
  ['Snowflake', 'snowflake', AI], ['Sierra', 'sierra', AI], ['Decagon', 'decagon', AI], ['Pinecone', 'pinecone', AI],
  ['Clay', 'claylabs', SAAS], ['Watershed', 'watershed', ENERGY], ['Whatnot', 'whatnot', ECOM], ['Benchling', 'benchling', HC],
  ['Cartesia', 'cartesia', AI], ['Physical Intelligence', 'physicalintelligence', AI], ['Figure AI', 'figure', AI],
  ['Abridge', 'abridge', HC], ['Hebbia', 'hebbia', AI], ['Writer', 'writer', AI], ['Jasper', 'jasper', AI],
];

const workday = [
  ['NVIDIA', 'nvidia|wd5|NVIDIAExternalCareerSite', AI], ['Salesforce', 'salesforce|wd12|External_Career_Site', SAAS],
  ['Adobe', 'adobe|wd5|external_experienced', SAAS], ['Walmart', 'walmart|wd5|WalmartExternal', ECOM],
  ['Target', 'target|wd5|targetcareers', ECOM], ['Intel', 'intel|wd1|External', MFG], ['Dell Technologies', 'dell|wd1|External', MFG],
  ['Capital One', 'capitalone|wd12|Capital_One', FIN], ['Mastercard', 'mastercard|wd1|CorporateCareers', FIN],
  ['PayPal', 'paypal|wd1|jobs', FIN], ['Workday', 'workday|wd5|Workday', SAAS], ['CVS Health', 'cvshealth|wd1|CVS_Health_Careers', HC],
  ['Boeing', 'boeing|wd1|EXTERNAL_CAREERS', AERO], ['Comcast', 'comcast|wd5|Comcast_Careers', TEL],
  ['Disney', 'disney|wd5|disneycareer', MEDIA], ['HP', 'hp|wd5|ExternalCareerSite', MFG],
  ['Humana', 'humana|wd5|Humana_External_Career_Site', HC], ['3M', '3m|wd1|Search', MFG], ['Chevron', 'chevron|wd5|jobs', ENERGY],
  ['Pfizer', 'pfizer|wd1|PfizerCareers', HC], ['T-Mobile', 'tmobile|wd1|External', TEL], ['Moderna', 'modernatx|wd1|M_tx', HC],
  ['Bank of America', 'ghr|wd1|Lateral-US', FIN], ['Accenture Federal', 'accenturefederalservices|wd1|AFS_Careers', CONS],
  ['Northrop Grumman', 'ngc|wd1|Northrop_Grumman_External_Site', AERO], ['General Motors', 'generalmotors|wd5|Careers_GM', AUTO],
  ['Ford', 'ford|wd1|Ford_Careers', AUTO], ['Johnson & Johnson', 'jj|wd5|JJ', HC], ['Medtronic', 'medtronic|wd1|MedtronicCareers', HC],
  ['Cisco', 'cisco|wd5|Cisco_Careers', TEL], ['Qualcomm', 'qualcomm|wd5|External', MFG], ['Micron', 'micron|wd1|External', MFG],
  ['Applied Materials', 'amat|wd1|External', MFG], ['Visa', 'visa|wd5|Visa', FIN], ['American Express', 'aexp|wd5|External', FIN],
  ['Fidelity', 'fmr|wd1|FidelityCareers', FIN], ['State Street', 'statestreet|wd1|Global', FIN], ['Morgan Stanley', 'ms|wd5|External', FIN],
  ['Elevance Health', 'elevancehealth|wd1|ANT', HC], ['UnitedHealth Group', 'uhg|wd1|UHG', HC], ['Kaiser Permanente', 'kp|wd5|KPCareers', HC],
  ['Lockheed Martin', 'lmco|wd1|LMCareers', AERO], ['Raytheon (RTX)', 'globalhr|wd5|REC_RTX_Ext_Gateway', AERO],
  ['GE Aerospace', 'geaerospace|wd5|GE_ExternalSite', AERO], ['Nike', 'nike|wd1|nke', ECOM], ['Home Depot', 'homedepot|wd5|CareerDepot', ECOM],
  ['Lowe\'s', 'lowes|wd5|LWS_External_CS', ECOM], ['Best Buy', 'bestbuy|wd5|BestBuy', ECOM], ['Starbucks', 'starbucks|wd1|StarbucksExternalCareers', TRAVEL],
  ['Marriott', 'marriott|wd5|Marriott_Careers', TRAVEL], ['Hilton', 'hilton|wd1|Hilton_Careers', TRAVEL], ['FedEx', 'fedex|wd1|FXE-LAC_External_Career_Site', LOG],
  ['UPS', 'ups|wd5|UPS_External_Career_Site', LOG], ['Verizon', 'verizon|wd12|verizon-careers', TEL], ['AT&T', 'att|wd1|ATTGeneral', TEL],
  ['Charter (Spectrum)', 'charter|wd5|Charter_Careers', TEL], ['Warner Bros. Discovery', 'warnerbros|wd5|global', MEDIA],
  ['Paramount', 'paramount|wd5|Careers', MEDIA], ['Electronic Arts', 'ea|wd1|EA_Careers', GAME], ['Activision Blizzard', 'activision|wd1|External', GAME],
  ['Deloitte US', 'deloitte|wd5|US_Careers', CONS], ['PwC US', 'pwc|wd3|US_Entry_Level_Careers', CONS], ['Booz Allen', 'bah|wd1|BAH_Jobs', CONS],
  ['Autodesk', 'autodesk|wd1|Ext', SAAS], ['ServiceNow', 'servicenow|wd1|ServiceNow', SAAS], ['Intuit', 'intuit|wd1|Intuit', FIN],
  ['eBay', 'ebay|wd5|apply', ECOM], ['Uber', 'uber|wd5|Uber', AUTO], ['Expedia', 'expedia|wd5|search', TRAVEL],
];

const smartrecruiters = [
  ['Visa (SR)', 'Visa', FIN], ['ServiceNow (SR)', 'ServiceNow', SAAS], ['Bosch USA', 'BoschGroup', MFG],
  ['McDonald\'s', 'McDonaldsCorporation', TRAVEL], ['Square (Block)', 'Square', FIN], ['LinkedIn', 'LinkedIn3', MEDIA],
];

// Large US employers whose career platform is auto-discovered (careers-page crawl).
const discover = [
  ['Apple', 'apple.com', MFG], ['Microsoft', 'microsoft.com', SAAS], ['Google', 'google.com', AI], ['Amazon', 'amazon.jobs', ECOM],
  ['Meta', 'metacareers.com', MEDIA], ['IBM', 'ibm.com', CONS], ['Oracle', 'oracle.com', SAAS], ['JPMorgan Chase', 'jpmorganchase.com', FIN],
  ['Goldman Sachs', 'goldmansachs.com', FIN], ['Citi', 'citigroup.com', FIN], ['Wells Fargo', 'wellsfargo.com', FIN],
  ['Charles Schwab', 'schwab.com', FIN], ['BlackRock', 'blackrock.com', FIN], ['Tesla', 'tesla.com', AUTO], ['Costco', 'costco.com', ECOM],
  ['Kroger', 'kroger.com', ECOM], ['Walgreens', 'walgreens.com', HC], ['Johns Hopkins Medicine', 'hopkinsmedicine.org', HC],
  ['Mayo Clinic', 'mayoclinic.org', HC], ['Cleveland Clinic', 'clevelandclinic.org', HC], ['HCA Healthcare', 'hcahealthcare.com', HC],
  ['Abbott', 'abbott.com', HC], ['Merck', 'merck.com', HC], ['Eli Lilly', 'lilly.com', HC], ['AbbVie', 'abbvie.com', HC],
  ['Amgen', 'amgen.com', HC], ['Gilead', 'gilead.com', HC], ['Regeneron', 'regeneron.com', HC], ['Genentech', 'gene.com', HC],
  ['Procter & Gamble', 'pg.com', MFG], ['PepsiCo', 'pepsico.com', MFG], ['Coca-Cola', 'coca-colacompany.com', MFG],
  ['Caterpillar', 'caterpillar.com', MFG], ['Deere & Company', 'deere.com', MFG], ['Honeywell', 'honeywell.com', MFG],
  ['General Dynamics', 'gd.com', AERO], ['L3Harris', 'l3harris.com', AERO], ['Leidos', 'leidos.com', CONS], ['SAIC', 'saic.com', CONS],
  ['CACI', 'caci.com', CONS], ['ExxonMobil', 'exxonmobil.com', ENERGY], ['Duke Energy', 'duke-energy.com', ENERGY],
  ['NextEra Energy', 'nexteraenergy.com', ENERGY], ['Delta Air Lines', 'delta.com', TRAVEL], ['United Airlines', 'united.com', TRAVEL],
  ['American Airlines', 'aa.com', TRAVEL], ['Southwest Airlines', 'southwest.com', TRAVEL], ['DoorDash', 'doordash.com', ECOM],
  ['Snap', 'snap.com', MEDIA], ['X (Twitter)', 'x.com', MEDIA], ['Shopify', 'shopify.com', ECOM], ['Block', 'block.xyz', FIN],
  ['Zoom', 'zoom.us', SAAS], ['Slack', 'slack.com', SAAS], ['Box', 'box.com', SAAS], ['DocuSign', 'docusign.com', SAAS],
  ['Splunk', 'splunk.com', SEC], ['Fortinet', 'fortinet.com', SEC], ['VMware', 'vmware.com', SAAS], ['Broadcom', 'broadcom.com', MFG],
  ['AMD', 'amd.com', MFG], ['Texas Instruments', 'ti.com', MFG], ['Western Digital', 'westerndigital.com', MFG],
  ['Lam Research', 'lamresearch.com', MFG], ['KLA', 'kla.com', MFG], ['Analog Devices', 'analog.com', MFG],
  ['Accenture', 'accenture.com', CONS], ['McKinsey', 'mckinsey.com', CONS], ['Boston Consulting Group', 'bcg.com', CONS],
  ['Bain & Company', 'bain.com', CONS], ['EY', 'ey.com', CONS], ['KPMG US', 'kpmg.com', CONS], ['Prudential', 'prudential.com', FIN],
  ['MetLife', 'metlife.com', FIN], ['Progressive', 'progressive.com', FIN], ['Allstate', 'allstate.com', FIN],
  ['State Farm', 'statefarm.com', FIN], ['USAA', 'usaa.com', FIN], ['Discover', 'discover.com', FIN], ['Synchrony', 'synchrony.com', FIN],
  ['Ally', 'ally.com', FIN], ['Robert Half', 'roberthalf.com', CONS], ['Cognizant', 'cognizant.com', CONS], ['Infosys', 'infosys.com', CONS],
  ['Epic Systems', 'epic.com', HC], ['Cerner (Oracle Health)', 'oracle.com/health', HC], ['Netflix Studios', 'jobs.netflix.com', MEDIA],
  ['Bloomberg', 'bloomberg.com', FIN], ['Two Sigma', 'twosigma.com', FIN], ['Citadel', 'citadel.com', FIN], ['Jane Street', 'janestreet.com', FIN],
  ['DE Shaw', 'deshaw.com', FIN], ['Hudson River Trading', 'hudsonrivertrading.com', FIN], ['Jump Trading', 'jumptrading.com', FIN],
  ['Lockheed Martin Space', 'lockheedmartinjobs.com', AERO], ['Blue Origin', 'blueorigin.com', AERO], ['Sierra Space', 'sierraspace.com', AERO],
];

function build() {
  const rows = [];
  for (const [name, token, ind] of greenhouse) rows.push([name, 'greenhouse', token, ind]);
  for (const [name, token, ind] of lever) rows.push([name, 'lever', token, ind]);
  for (const [name, token, ind] of ashby) rows.push([name, 'ashby', token, ind]);
  for (const [name, token, ind] of workday) rows.push([name, 'workday', token, ind]);
  for (const [name, token, ind] of smartrecruiters) rows.push([name, 'smartrecruiters', token, ind]);
  for (const [name, domain, ind] of discover) rows.push([name, 'discover', domain, ind]);
  return rows;
}

module.exports = build();
module.exports.SEED_VERSION = 2;
