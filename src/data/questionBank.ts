// Pre-written knowledge-check questions: the deterministic fallback when no LLM is set or its questions fail
// validation. Seed data, fictional. Every question cites its document section and a quote that appears word for
// word in that document (checked by src/lib/quiz.test.ts). The first option is the correct one; options are
// shuffled each time a question is served.
import type { QuizQuestion } from "@/lib/types";

type Def = [question: string, options: [string, string, string, string], section: string, quote: string];

const DOC_TITLE: Record<string, string> = {
  doc_posh: "POSH overview",
  doc_pii: "PII & data handling",
  doc_conduct: "Code of conduct",
  doc_leave: "Leave policy summary",
  doc_support: "Employee support directory",
  doc_labour: "Labour law & statutory basics",
  doc_learn_tech: "Technology learning path",
  doc_learn_hr: "HR learning path",
  doc_learn_cs: "Customer Success learning path",
  doc_learn_product: "Product learning path",
  doc_business: "Business overview",
};

const BANK: Record<string, Def[]> = {
  doc_business: [
    ["Which three products does AceVector sell?", ["Hire, Onboard and Assist", "Payroll, Hire and Assist", "Onboard, Payroll and Travel", "Hire, Learn and Pay"], "Three products", "Hire for applicant tracking, Onboard for 90-day plans and check-ins, and Assist for an employee help desk"],
    ["Which function keeps customers healthy and renews them?", ["Customer Success", "Product", "Technology", "Operations"], "How the functions fit", "Customer Success keeps customers healthy and renews them"],
    ["How does AceVector make money?", ["Annual subscriptions priced per employee", "One-time licence fees", "Advertising", "Consulting hours"], "How we make money", "annual subscriptions priced per employee"],
    ["What is AceVector's north-star metric?", ["Weekly active managers", "Monthly revenue", "Number of people hired", "Support tickets closed"], "North-star metric", "weekly active managers"],
    ["How often does Product review customer requests?", ["Every two weeks", "Every day", "Once a quarter", "Once a year"], "How work flows", "Product reviews requests every two weeks"],
    ["Roughly how much of revenue comes from renewals?", ["About 70%", "About 10%", "About 30%", "All of it"], "How we make money", "renewals are about 70% of revenue"],
  ],
  doc_posh: [
    ["By when must the POSH training be completed?", ["Within your first week (by Day 7)", "By Day 30", "By Day 90", "Before your first day"], "Training is mandatory", "must be completed within your first week (by Day 7)"],
    ["How do you raise a POSH complaint?", ["In writing to ic@acevector.example", "Verbally to your buddy", "In the #general Slack channel", "Only through the Day-30 survey"], "Internal Committee (IC)", "complaints can be raised in writing to ic@acevector.example"],
    ["How long does the Internal Committee have to complete an inquiry?", ["90 days", "7 days", "30 days", "One year"], "Internal Committee (IC)", "The IC must complete an inquiry within 90 days"],
    ["Where does AceVector's zero-tolerance policy apply?", ["In the office, at offsites and online", "Only in the office", "Only during working hours", "Only within your own team"], "zero tolerance", "in the office, at offsites and online"],
    ["What is retaliation against someone who complains?", ["Misconduct in itself", "Allowed if the complaint is rejected", "A matter for the manager only", "Not covered by the policy"], "Complaints", "retaliation is itself misconduct"],
    ["About how long does the POSH training take?", ["About 60 minutes", "About 10 minutes", "About 4 hours", "A full day"], "Training is mandatory", "It takes about 60 minutes"],
  ],
  doc_pii: [
    ["Within how long must you report a suspected data leak?", ["24 hours", "7 days", "By the end of the month", "Only once it's confirmed"], "Report a suspected data leak", "Report a suspected data leak within 24 hours"],
    ["Which of these is PII?", ["A colleague's PAN or Aadhaar number", "The company's public office address", "Product release notes", "The office Wi-Fi name"], "PII", "PAN, Aadhaar, bank details, health data"],
    ["May you paste employee PII into a public AI tool to summarise it?", ["No — never into personal or public AI tools", "Yes, if you delete it afterwards", "Yes, if your manager agrees", "Yes, for internal documents only"], "Never paste", "Never paste customer or employee PII into personal tools, public AI tools"],
    ["How should you share a file that contains PII?", ["Through company Drive with named access", "With an \"anyone with the link\" share", "From your personal email", "On a messaging app"], "Share files", "Share files only through company Drive with named access"],
    ["About how long is the PII training?", ["About 30 minutes", "About 90 minutes", "About 5 minutes", "About 3 hours"], "PII training is mandatory", "together with POSH (about 30 minutes)"],
  ],
  doc_conduct: [
    ["Gifts above which value must be declared to HR?", ["₹5,000", "₹500", "₹50,000", "No gift ever needs declaring"], "Act with integrity", "gifts over ₹5,000 must be declared to HR"],
    ["By when must you declare a conflict of interest?", ["Within 30 days of joining, on HRMS", "Within 7 days of joining", "At your 90-day check", "Only if someone asks"], "Declare conflicts of interest", "on HRMS within 30 days of joining"],
    ["Does confidentiality end when you leave AceVector?", ["No — it continues after you leave", "Yes, on your last day", "After one year", "Only for customer data"], "Confidential information", "Confidential information stays confidential, also after you leave"],
    ["Which channel lets you raise a concern anonymously?", ["The ethics line, ethics@acevector.example", "A post in #general", "Your Day-30 survey", "There is no anonymous channel"], "Raise concerns", "the anonymous ethics line ethics@acevector.example"],
    ["Which of these is a conflict of interest you must declare?", ["A relative working at one of our vendors", "A friend in another team", "A hobby unrelated to work", "Owning a laptop"], "Declare conflicts of interest", "side businesses, relatives at vendors"],
  ],
  doc_leave: [
    ["How many days of earned leave do you get a year?", ["18 days", "12 days", "24 days", "10 days"], "Earned leave", "18 days a year, accrued monthly"],
    ["When do you need a medical certificate for sick leave?", ["For more than 2 consecutive sick days", "For any sick day", "Only after 10 sick days", "Never"], "Casual / sick leave", "A medical certificate is needed for more than 2 consecutive sick days"],
    ["How far ahead should you apply for planned leave?", ["At least 3 working days, on HRMS", "The same morning", "At least a month", "No need to apply"], "How to apply", "apply on HRMS at least 3 working days ahead for planned leave"],
    ["From when can you use casual / sick leave?", ["From Day 1", "After your first month", "After probation", "After 6 months"], "Casual / sick leave", "12 days a year, available from Day 1"],
    ["How many public holidays are there?", ["10 fixed plus 2 optional", "12 fixed", "8 fixed plus 4 optional", "As many as you like"], "Public holidays", "10 fixed holidays plus 2 optional holidays"],
  ],
  doc_support: [
    ["Who do you contact about salary or tax declarations?", ["The payroll team, payroll@acevector.example", "IT Helpdesk", "Facilities", "Your buddy only"], "Payroll, salary, tax declarations", "payroll@acevector.example"],
    ["Who handles your seat, ID card and parking?", ["Facilities, facilities@acevector.example", "Payroll", "The Internal Committee", "IT Helpdesk"], "Seat, ID card, parking", "facilities@acevector.example"],
    ["You're locked out of your account. Who helps?", ["IT Helpdesk: it-help@acevector.example or #it-help", "Facilities", "Payroll", "Your People Partner only"], "Laptop, access, passwords", "it-help@acevector.example, #it-help"],
    ["Where do POSH concerns go?", ["The Internal Committee, ic@acevector.example", "IT Helpdesk", "Payroll", "Facilities"], "POSH concerns", "ic@acevector.example"],
    ["Who answers leave and onboarding policy questions?", ["Meera Joshi, People Partner", "The payroll team", "IT Helpdesk", "Facilities"], "Leave, policies, onboarding questions", "meera@acevector.example"],
  ],
  doc_labour: [
    ["How much does an employee contribute to Provident Fund?", ["12% of basic salary", "5% of gross salary", "Nothing — only the employer pays", "A fixed ₹1,000 a month"], "Provident Fund (PF)", "12% of basic salary from the employee"],
    ["Up to what monthly earnings does ESI cover employees?", ["₹21,000 a month", "₹15,000 a month", "₹50,000 a month", "Everyone, whatever they earn"], "ESI", "covers employees earning up to ₹21,000 a month"],
    ["When does gratuity become payable?", ["After 5 years of continuous service", "After 1 year", "After probation", "Only at retirement"], "Gratuity", "payable after 5 years of continuous service"],
    ["What does the Shops & Establishments Act set?", ["Working hours, weekly offs and leave records", "Salary bands", "Bonus amounts", "Promotion criteria"], "Shops & Establishments Act", "sets working hours, weekly offs and leave records"],
    ["A candidate asks whether they'll get a statutory benefit. What do you do?", ["Check with Ananya Sharma before promising anything", "Promise it to close the hire", "Tell them to search online", "Say no to be safe"], "Your role", "check with Ananya Sharma first"],
  ],
  doc_learn_tech: [
    ["How many approvals does a pull request need?", ["Two", "One", "Three", "None for small PRs"], "Week 1–2", "two approvals, small PRs, tests required"],
    ["What do you ship in Week 1?", ["A starter PR", "A full feature", "An architecture proposal", "Nothing — Week 1 is reading only"], "Week 1", "ship a starter PR"],
    ["What should you be doing by Day 90?", ["Be on the on-call rotation", "Lead the team", "Rewrite the codebase", "Still shadowing only"], "By Day 90", "be on the on-call rotation"],
    ["How long is the on-call shadowing in Weeks 2–3?", ["One shift", "A full week", "A month", "There is none"], "Week 2–3", "on-call shadowing for one shift"],
    ["What do you own in Week 4?", ["A small feature, end-to-end", "The release process", "The on-call rotation", "Hiring"], "Week 4", "own a small feature end-to-end"],
  ],
  doc_learn_hr: [
    ["Which tools are you trained on in Week 1?", ["HRMS and ATS", "Jira and GitHub", "The CRM", "Payroll software only"], "Week 1", "HRMS and ATS training"],
    ["What do you sign in Week 1?", ["A confidentiality sign-off for employee data", "Your appraisal", "A vendor contract", "Nothing"], "Week 1", "confidentiality sign-off for employee data"],
    ["What do you do in Weeks 3–4?", ["Shadow a full hiring or people-ops cycle with your buddy", "Run payroll alone", "Write the leave policy", "Present to the CEO"], "Week 3–4", "shadow a full hiring or people-ops cycle with your buddy"],
    ["What happens between Day 50 and Day 88?", ["You run one People-Ops improvement project", "You repeat your onboarding", "You take your earned leave", "Nothing is planned"], "Day 50–88", "run one People-Ops improvement project"],
    ["What should you handle on your own by Day 90?", ["A hiring pipeline or employee query queue", "The whole HR department", "Company-wide payroll", "Only your own onboarding"], "By Day 90", "handle a hiring pipeline or employee query queue independently"],
  ],
  doc_learn_cs: [
    ["How fast must a P1 escalation be handled?", ["Within 2 hours", "Within a day", "Within a week", "When the customer calls again"], "Week 2", "P1 within 2 hours"],
    ["Which certification do you take in Week 1?", ["Demo certification in product training", "A sales licence", "A security certification", "None"], "Week 1", "product training (demo certification)"],
    ["What should you be able to do by Day 90?", ["Run a QBR on your own", "Manage the CS team", "Price new contracts", "Only sit in on calls"], "By Day 90", "run a QBR on your own"],
    ["What do you own between Day 35 and Day 60?", ["Your first small book of accounts", "All enterprise accounts", "The escalation matrix", "Nothing yet"], "Day 35–60", "own your first small book of accounts"],
    ["What do you sit in on in Weeks 3–4?", ["Renewals and QBR calls with your buddy", "Board meetings", "Engineering stand-ups", "Interviews"], "Week 3–4", "sit in on renewals and QBR calls with your buddy"],
  ],
  doc_learn_product: [
    ["How many customer interviews do you sit in on in Weeks 2–3?", ["At least three", "One", "Ten", "None"], "Week 2–3", "sit in on at least three customer interviews"],
    ["What do you do between Day 35 and Day 50?", ["Write and present a PRD for a small feature", "Run the roadmap review", "Hire a designer", "Ship a pricing change"], "Day 35–50", "write and present a PRD for a small feature"],
    ["What should you own by Day 90?", ["One roadmap item, end-to-end", "The whole roadmap", "The analytics stack", "Nothing yet"], "By Day 90", "own one roadmap item end-to-end"],
    ["Who walks you through the roadmap and metrics in Week 1?", ["Your manager", "Your buddy", "A customer", "The CEO"], "Week 1", "roadmap & metrics walkthrough with your manager"],
    ["What do you shadow with your buddy in Weeks 1–2?", ["One discovery cycle", "A sales call", "An incident review", "A board meeting"], "Week 1–2", "shadow one discovery cycle with your buddy"],
  ],
};

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const QUESTION_BANK: Record<string, QuizQuestion[]> = Object.fromEntries(
  Object.entries(BANK).map(([doc_id, defs]) => [
    doc_id,
    defs.map(([q, options, section, quote], i) => ({
      id: `${doc_id}__b${i + 1}`,
      q,
      options: [...options],
      answer: 0,
      explanation: `The ${DOC_TITLE[doc_id]} says: “${sentence(quote)}”.`,
      source: { doc_id, section, quote },
    })),
  ]),
);
