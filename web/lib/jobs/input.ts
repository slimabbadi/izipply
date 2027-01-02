import { z } from 'zod';
import { ARRANGEMENTS } from '@shared/types';
import { sanitizeCompanyMeta, sanitizeItems } from '@shared/job-details';
import { stripUnprintable } from '../unprintable';

const metaValue = z.string().optional();
/** Posting details as a form or a file carries them, cleaned by the same rules as a sync push. */
export const details = {
  companyMeta: z.object({
    website: metaValue, industry: metaValue, size: metaValue, description: metaValue,
    employmentType: metaValue, salary: metaValue, workMode: metaValue,
  }).transform(sanitizeCompanyMeta).optional(),
  requirements: z.array(z.string()).transform(sanitizeItems).optional(),
  tasks: z.array(z.string()).transform(sanitizeItems).optional(),
};

const cleanText = (limit: z.ZodString) => z.string().transform(stripUnprintable).pipe(limit);

/** New job fields only; existing text fields keep the limits they had before these fields existed. */
const cleanSalary = z.string().transform(stripUnprintable).transform((value) => value.trim()).pipe(z.string().max(120));
const cleanTag = z.string().transform(stripUnprintable).transform((value) => value.trim())
  .pipe(z.string().min(1).max(40));
const arrangementSchema = z.enum(ARRANGEMENTS).nullable();
const tagsSchema = z.array(cleanTag).max(20);

export const jobInput = z.object({
  company: cleanText(z.string().trim().max(200)),
  title: cleanText(z.string().trim().max(300)),
  location: cleanText(z.string().trim().max(200)),
  // Rendered as a link, so nothing but http(s).
  url: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]),
  notes: cleanText(z.string().max(20_000)),
  salary: cleanSalary.default(''),
  arrangement: arrangementSchema.default(null),
  tags: tagsSchema.default([]),
  favourite: z.boolean().default(false),
  appliedAt: z.date().nullable(),
  // Absent leaves a saved job's details alone.
  ...details,
});
/** What callers may pass: the new fields are optional, so older callers stay valid. */
export type JobInput = z.input<typeof jobInput>;

/** Parses only the new fields, leaving everything master already accepted untouched. */
export function newFieldsOf(input: JobInput) {
  return {
    salary: input.salary === undefined ? '' : cleanSalary.parse(input.salary),
    arrangement: input.arrangement === undefined ? null : arrangementSchema.parse(input.arrangement),
    tags: input.tags === undefined ? [] : tagsSchema.parse(input.tags),
    favourite: input.favourite === undefined ? false : z.boolean().parse(input.favourite),
  };
}

/** The details the job page edits. A key that is present replaces that detail; an absent one is left alone. */
export const jobDetailsInput = z.object(details);
