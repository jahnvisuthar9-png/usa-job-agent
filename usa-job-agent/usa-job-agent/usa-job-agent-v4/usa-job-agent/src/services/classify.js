'use strict';
// Rule-based classifiers used by the market report and filters.
//  - category (job niche) from the job title, falling back to the description
//  - industry (company domain) from the company's known industry, else inferred
//    from the job description / source.

const CATEGORIES = [
  ['AI / Machine Learning', /\b(ai|a\.i\.|ml|mlops|machine learning|deep learning|llms?|genai|generative|nlp|natural language|computer vision|applied scientist|research scientist|ai engineer|prompt engineer|reinforcement learning|neural)\b/i],
  ['Data Engineering', /\b(data engineer(ing)?|etl|data platform|data architect|analytics engineer|data warehouse|big data|data infrastructure)\b/i],
  ['Data Science & Analytics', /\b(data scien(ce|tist)|data analyst|analytics|business intelligence|bi (developer|analyst)|statistician|quantitative analyst|insights analyst|reporting analyst)\b/i],
  ['Cybersecurity', /\b(security|cyber|infosec|soc analyst|penetration|pentest|identity and access|iam|threat|vulnerability|appsec|grc)\b/i],
  ['DevOps / Cloud / SRE', /\b(devops|dev ops|sre|site reliability|cloud (engineer|architect)|infrastructure engineer|platform engineer|kubernetes|systems engineer|network engineer|devsecops|release engineer)\b/i],
  ['QA / Testing', /\b(qa|quality assurance|test(ing)? engineer|sdet|automation tester|software tester)\b/i],
  ['Hardware / Electrical / Embedded', /\b(hardware|electrical|asic|fpga|firmware|embedded|silicon|rf engineer|mechanical engineer|manufacturing engineer|robotics|chip|semiconductor|pcb)\b/i],
  ['Software Engineering', /\b(software|developer|programmer|sde|swe|full[- ]?stack|front[- ]?end|back[- ]?end|mobile engineer|ios|android|web engineer|engineer(ing)? manager|staff engineer|principal engineer|member of technical staff|application engineer)\b/i],
  ['Product Management', /\b(product manager|product owner|product lead|head of product|group product|technical product)\b/i],
  ['Project / Program Management', /\b(project manager|program manager|scrum master|pmo|delivery manager|technical program)\b/i],
  ['Design / UX', /\b(designer|ux|ui\b|user experience|user research|creative director|graphic|visual design|brand design)\b/i],
  ['IT & Support', /\b(it (support|specialist|manager|analyst|technician)|help ?desk|service desk|desktop support|system administrator|sysadmin|technical support)\b/i],
  ['Sales & Business Development', /\b(sales|account executive|business development|bdr|sdr|account manager|partnerships|revenue|solutions consultant|pre-?sales|sales engineer)\b/i],
  ['Marketing & Communications', /\b(marketing|growth|seo|sem|content|communications|social media|brand|public relations|pr manager|copywriter|demand gen)\b/i],
  ['Customer Success & Support', /\b(customer (success|support|service|experience)|support specialist|client success|onboarding specialist|call center)\b/i],
  ['Finance & Accounting', /\b(financ(e|ial)|accountant|accounting|controller|fp&a|tax|audit|treasury|payroll|bookkeep|actuar|underwriter|investment|analyst, finance|cpa)\b/i],
  ['HR & Recruiting', /\b(recruit(er|ing)|talent|human resources|hr\b|people (ops|operations|partner)|hrbp|compensation|benefits)\b/i],
  ['Legal & Compliance', /\b(legal|counsel|attorney|lawyer|paralegal|compliance|privacy|regulatory)\b/i],
  ['Healthcare & Medical', /\b(nurse|rn\b|lpn|physician|doctor|medical|clinical|clinic|pharmac|therapist|health|dental|patient|caregiver|radiolog|surgical|nursing|md\b|np\b|psychiatr|veterinar)\b/i],
  ['Operations & Supply Chain', /\b(operations|logistics|supply chain|warehouse|procurement|purchasing|inventory|fulfillment|dispatcher|fleet|planner|buyer)\b/i],
  ['Education & Training', /\b(teacher|instructor|tutor|professor|education|curriculum|trainer|learning (and|&) development|faculty|lecturer)\b/i],
  ['Research & Science', /\b(research(er)?|scientist|chemist|biolog|laboratory|lab tech|physicist|postdoc)\b/i],
  ['Administrative', /\b(administrative|admin assistant|executive assistant|office manager|receptionist|coordinator|clerk|secretary)\b/i],
  ['Skilled Trades & Manufacturing', /\b(technician|mechanic|electrician|plumber|welder|machinist|assembler|operator|maintenance|hvac|driver|construction|carpenter|installer|production)\b/i],
  ['Executive / Leadership', /\b(chief|ceo|cto|cfo|coo|vp|vice president|president|head of|general manager|director)\b/i],
  ['Engineering (General)', /\b(engineer|engineering)\b/i],
];

const CATEGORY_NAMES = [...CATEGORIES.map(([n]) => n), 'Other'];

function classifyCategory(title, description = '') {
  const t = String(title || '');
  for (const [name, re] of CATEGORIES) if (re.test(t)) return name;
  // Fallback: look at the start of the description
  const d = String(description || '').slice(0, 600);
  for (const [name, re] of CATEGORIES.slice(0, 8)) if (re.test(d)) return name;
  return 'Other';
}

const INDUSTRIES = [
  ['Government & Public Sector', /\b(federal|government|public sector|department of|state of|county|city of|municipal|agency)\b/i],
  ['Crypto & Web3', /\b(crypto|blockchain|web3|defi|bitcoin|ethereum|nft|token)\b/i],
  ['Fintech & Financial Services', /\b(fintech|bank(ing)?|payments?|lending|loans?|credit card|insurance|insurtech|brokerage|trading|wealth|asset management|investment|financial services|mortgage)\b/i],
  ['Healthcare & Biotech', /\b(health ?care|hospital|patients?|clinical|biotech|pharma(ceutical)?|medical device|life sciences|therapeutics|genomics|telehealth|health system)\b/i],
  ['Cybersecurity', /\b(cybersecurity|security platform|threat detection|zero trust|endpoint security)\b/i],
  ['AI & Data', /\b(artificial intelligence|machine learning platform|ai company|ai lab|data platform|llm|foundation models?)\b/i],
  ['E-commerce & Retail', /\b(e-?commerce|retail(er)?|marketplace|shopping|consumer goods|grocery|apparel|merchandis)\b/i],
  ['Media & Entertainment', /\b(media|entertainment|streaming|music|film|publishing|news|content platform|advertising|adtech)\b/i],
  ['Gaming', /\b(gaming|video games?|game studio|esports)\b/i],
  ['Education & EdTech', /\b(edtech|education(al)?|learning platform|university|school district|students)\b/i],
  ['Automotive & Mobility', /\b(automotive|vehicles?|autonomous driving|electric vehicle|\bev\b|mobility|rideshare|transportation)\b/i],
  ['Aerospace & Defense', /\b(aerospace|defense|satellite|space|aviation|aircraft|missile|national security)\b/i],
  ['Energy & Climate', /\b(energy|climate|solar|renewable|oil and gas|utilities|battery|clean ?tech|carbon)\b/i],
  ['Logistics & Supply Chain', /\b(logistics|freight|shipping|supply chain|delivery|warehousing)\b/i],
  ['Telecommunications', /\b(telecom(munications)?|wireless|5g|broadband|carrier)\b/i],
  ['Real Estate & Construction', /\b(real estate|property|proptech|construction|homebuilder)\b/i],
  ['Travel & Hospitality', /\b(travel|hospitality|hotel|airline|restaurant|food service)\b/i],
  ['Manufacturing & Industrial', /\b(manufacturing|industrial|factory|semiconductor|chemicals)\b/i],
  ['Consulting & Professional Services', /\b(consulting|consultancy|professional services|staffing|agency clients|accounting firm)\b/i],
  ['Nonprofit', /\b(non-?profit|charity|foundation|ngo|mission-driven organization)\b/i],
  ['Software & SaaS', /\b(saas|software company|platform|developer tools|cloud|b2b software|api)\b/i],
];

const INDUSTRY_NAMES = [...INDUSTRIES.map(([n]) => n), 'Other / Unknown'];

function classifyIndustry({ companyIndustry, source, description }) {
  if (companyIndustry) return companyIndustry;
  if (source === 'usajobs') return 'Government & Public Sector';
  const d = String(description || '').slice(0, 4000);
  for (const [name, re] of INDUSTRIES) if (re.test(d)) return name;
  return 'Other / Unknown';
}

// Skills tracked in the market report (label, tsquery-safe term)
const SKILLS = [
  'Python', 'Java', 'JavaScript', 'TypeScript', 'Golang', 'Rust', 'C++', 'C#', 'Ruby', 'PHP', 'Scala', 'Kotlin', 'Swift',
  'SQL', 'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Snowflake', 'Databricks', 'Spark', 'Kafka', 'Airflow', 'dbt',
  'React', 'Angular', 'Vue', 'Node.js', 'Django', 'Spring', '.NET', 'GraphQL',
  'AWS', 'Azure', 'GCP', 'Kubernetes', 'Docker', 'Terraform', 'Linux',
  'PyTorch', 'TensorFlow', 'LLM', 'RAG', 'LangChain', 'OpenAI', 'NLP', 'Computer Vision', 'MLOps',
  'Tableau', 'Power BI', 'Excel', 'Salesforce', 'SAP', 'Figma', 'Jira',
];

module.exports = { classifyCategory, classifyIndustry, CATEGORY_NAMES, INDUSTRY_NAMES, SKILLS };
