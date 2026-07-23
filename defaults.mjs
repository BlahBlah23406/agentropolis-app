// defaults.mjs — the default city and the prefab palette.
//
// Pure data + zero imports, so this file loads unchanged in the browser
// (imported by city.js) AND in Node (imported by core.mjs / the api
// functions). It is the single source of truth for the starter city.
//
// CAPABILITY IDS ARE A WIRE PROTOCOL. The eleven ids below
// (calendar, mail, docs, engineering, research, privacy, audit, memory,
// works, protocol, delivery) are referenced by the prefab palette and by
// the merge/validate rules. A custom city may RENAME or GROUP them (via a
// building's `absorbs` list); it may never delete or redefine them. Every
// capability always resolves to exactly one building.

export const DEFAULT_REGISTRY = {
  version: 1,
  note: 'Default capability registry for Agentropolis. Every department is answered by whatever OpenAI-compatible model the visitor configures.',
  governor: {
    id: 'governor',
    name: "Governor's Office",
    minister: 'The Chief of Staff',
    role: 'The GOVERNOR is you. The Chief of Staff receives every order, routes it to the right department, and reports back. General questions with no clear owner are answered here.',
    icon: 'capitol',
    color: '#f5c542',
  },
  departments: [
    { id: 'calendar', name: 'Dept. of Scheduling', minister: 'Minister of Scheduling',
      role: 'Calendars and time: events, agendas, availability, reminders, planning around dates.',
      icon: 'clocktower', color: '#56c8ff' },
    { id: 'mail', name: 'Dept. of Correspondence', minister: 'Minister of Correspondence',
      role: 'Email and messages: screening, drafting, replies, tone and etiquette.',
      icon: 'postoffice', color: '#7ce0a3' },
    { id: 'docs', name: 'Dept. of Records', minister: 'Minister of Records',
      role: 'Documents and files: writing, summarizing, editing, organizing, spreadsheets.',
      icon: 'archive', color: '#c9a7ff' },
    { id: 'engineering', name: 'Ministry of Engineering', minister: 'Chief Engineer',
      role: 'All code: writing, debugging, refactoring, scripts, architecture, technical how-to.',
      icon: 'factory', color: '#f5a742' },
    { id: 'research', name: 'Ministry of Research', minister: 'Minister of Research',
      role: 'Facts, explanations, comparisons and analysis. Deep reading and reasoning over a topic.',
      icon: 'observatory', color: '#8ea4cc' },
    { id: 'privacy', name: 'Privacy Shield Bureau', minister: 'Privacy Marshal',
      role: 'Safety, privacy, security and data-handling questions; what to share and what to guard.',
      icon: 'shield', color: '#46d68c' },
    { id: 'audit', name: 'Independent Audit Agency', minister: 'Auditor General',
      role: 'Review and quality control: checking work, finding mistakes, verifying claims, second opinions.',
      icon: 'courthouse', color: '#e5484d' },
    { id: 'memory', name: 'Memory Institute', minister: 'Keeper of Memory',
      role: 'Knowledge, notes and recall: definitions, references, remembering context and prior facts.',
      icon: 'library', color: '#b58ef7' },
    { id: 'works', name: 'Public Works', minister: 'Minister of Works',
      role: 'Getting things built and done: project breakdowns, checklists, step-by-step plans, logistics.',
      icon: 'depot', color: '#4f8ef7' },
    { id: 'protocol', name: 'Protocol Office', minister: 'Chief of Protocol',
      role: 'Process, etiquette and coordination: how to run meetings, formats, ceremonies, scheduling flow.',
      icon: 'belltower', color: '#f7d94f' },
    { id: 'delivery', name: 'Delivery Depot', minister: 'Postmaster of Deliveries',
      role: 'Formatting and packaging an answer for its destination: exports, hand-offs, final polish.',
      icon: 'hangar', color: '#5dd3c8' },
  ],
};

export const ASSETS = {
  note: 'Prefab library for the city builder. `absorbs` lists the capability ids a building placed from this prefab will represent.',
  capabilities: ['calendar', 'mail', 'docs', 'engineering', 'research', 'privacy', 'audit', 'memory', 'works', 'protocol', 'delivery'],
  assets: {
    buildings: {
      research_lab: { name: 'Research Lab', description: 'Deep reading, facts and analysis.', icon: 'observatory', color: '#8ea4cc', absorbs: ['research'] },
      coding_forge: { name: 'Coding Forge', description: 'Engineering and script development.', icon: 'factory', color: '#f5a742', absorbs: ['engineering'] },
      memory_vault: { name: 'Memory Vault', description: 'Knowledge, notes and recall.', icon: 'library', color: '#b58ef7', absorbs: ['memory'] },
      security_bunker: { name: 'Security Bunker', description: 'Privacy, safety and data-handling.', icon: 'shield', color: '#46d68c', absorbs: ['privacy'] },
      coord_center: { name: 'Coordination Center', description: 'Process, protocol and coordination.', icon: 'belltower', color: '#f7d94f', absorbs: ['protocol'] },
      scheduling_hall: { name: 'Scheduling Hall', description: 'Calendars, events and availability.', icon: 'clocktower', color: '#56c8ff', absorbs: ['calendar'] },
      post_office: { name: 'Post Office', description: 'Email and messages.', icon: 'postoffice', color: '#7ce0a3', absorbs: ['mail'] },
      records_archive: { name: 'Records Archive', description: 'Documents, files and sheets.', icon: 'archive', color: '#c9a7ff', absorbs: ['docs'] },
      audit_court: { name: 'Audit Court', description: 'Review, QA and verification.', icon: 'courthouse', color: '#e5484d', absorbs: ['audit'] },
      works_depot: { name: 'Works Depot', description: 'Plans, checklists and logistics.', icon: 'depot', color: '#4f8ef7', absorbs: ['works'] },
      delivery_hangar: { name: 'Delivery Hangar', description: 'Formatting and final hand-off.', icon: 'hangar', color: '#5dd3c8', absorbs: ['delivery'] },
    },
    vehicles: {
      data_truck: {
        name: 'Data Truck',
        description: 'Carries one package between two buildings. Colour encodes the ROUTE: official traffic goes through the Governor, direct traffic bypasses it.',
        icon: 'truck', durationMs: 2200,
        colors: { official: '#46d68c', direct: '#ff5d5d', default: '#8ea4cc' },
      },
    },
  },
};
