// @ts-check
'use strict';

const { z } = require('zod');

const subtopicSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().min(1).max(300),
  paragraphRef: z.string().max(100).optional(),
  skill: z.string().max(500).optional(),
  plannedCount: z.number().int().nonnegative().optional(),
  description: z.string().max(1000).optional(),
  dataFile: z.string().min(1).max(300).optional(),
}).strict();

const topicSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().min(1).max(300),
  optional: z.boolean().optional(),
  priority: z.string().max(20).optional(),
  paragraphs: z.string().max(200).optional(),
  subtopics: z.array(subtopicSchema),
}).strict();

const sectionSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().min(1).max(300),
  topics: z.array(topicSchema),
}).strict();

const gradeSchema = z.object({
  grade: z.number().int().min(1).max(11),
  sections: z.array(sectionSchema),
}).strict();

const courseSchema = z.object({
  id: z.enum(['matematika', 'algebra', 'geometry', 'probability', 'physics', 'informatics']),
  title: z.string().min(1).max(200),
  grades: z.array(gradeSchema),
}).strict();

const subjectSchema = z.object({
  id: z.enum(['math', 'physics', 'informatics']),
  title: z.string().min(1).max(200),
  courses: z.array(courseSchema),
}).strict();

const catalogSchema = z.object({
  schemaVersion: z.literal('1.0'),
  subjects: z.array(subjectSchema),
}).strict();

const taskSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,100}$/),
  type: z.literal('short_answer'),
  answer_rule: z.literal('roots'),
  difficulty: z.enum(['basic', 'intermediate', 'advanced']),
  subtopicId: z.string().min(1).max(100),
  statement: z.string().min(1).max(2000),
  answer: z.array(z.string().min(1).max(40)),
  answer_display: z.string().min(1).max(200),
  hint: z.string().min(1).max(1000),
  solution: z.string().min(1).max(4000),
}).strict();

const bankSchema = z.object({
  schemaVersion: z.literal('1.0'),
  sectionId: z.string().min(1).max(100),
  sectionTitle: z.string().min(1).max(300),
  topicId: z.string().min(1).max(100),
  topicTitle: z.string().min(1).max(300),
  subtopicId: z.string().min(1).max(100),
  subtopicTitle: z.string().min(1).max(300),
  subtopicParagraphRef: z.string().max(100).optional(),
  tasks: z.array(taskSchema),
}).strict();

module.exports = { catalogSchema, bankSchema, taskSchema };
