/** The native meeting summary engine (docs/MEETING_SUMMARY_ENGINE.md): plain TypeScript, no model, no network, no database. */
export const SUMMARY_LANGUAGES = ['AUTO', 'ENGLISH', 'HINDI', 'HINGLISH', 'MARATHI', 'GUJARATI'] as const;
export type SummaryLanguage = (typeof SUMMARY_LANGUAGES)[number];
export type DetectedLanguage = Exclude<SummaryLanguage, 'AUTO'> | 'PUNJABI' | 'BENGALI' | 'ASSAMESE' | 'ODIA' | 'TAMIL' | 'TELUGU' | 'KANNADA' | 'MALAYALAM' | 'URDU' | 'MIXED' | 'UNKNOWN';

export type SpeakerRole = 'CLIENT' | 'ASSOCIATE' | 'UNKNOWN';
export interface Utterance { speaker: string | null; role: SpeakerRole; text: string }
export interface SummaryInput {
  transcript: string;
  clientName?: string | null;
  businessName?: string | null;
  associateName?: string | null;
  language?: SummaryLanguage;
}
/** What a sentence of the summary rests on: shown beside the summary, so that a person can check it. */
export interface SummaryEvidence { statement: string; speaker: string | null; quote: string }
export type SummaryFlagKind = 'UNCLEAR' | 'INCOMPLETE' | 'LANGUAGE' | 'SPEAKERS' | 'NOT_SUMMARISED';
export interface SummaryFlag { kind: SummaryFlagKind; message: string; quote?: string }
export interface SummaryCorrection { from: string; to: string }
/** The same sentences by what they are for, each standing on its own (the demo reports show them so). Every sentence of the summary is in one of them. */
export interface SummarySections { summary: string[]; requirements: string[]; discussion: string[]; actionItems: string[] }
export interface MeetingSummaryResult {
  engineVersion: string;
  /** paragraphs parted by an empty line; '' when the transcript holds nothing that can be summarised */
  summary: string;
  sections: SummarySections;
  language: DetectedLanguage;
  evidence: SummaryEvidence[];
  flags: SummaryFlag[];
  corrections: SummaryCorrection[];
  stats: { captions: number; statements: number; duplicatesRemoved: number; speakers: string[] };
}
