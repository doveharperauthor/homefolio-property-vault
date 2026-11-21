// Copyright page generation + ISBN helpers (client-only, no deps).

export interface CopyrightConfig {
  year: number;
  authorName: string;
  edition: string;
  imprintName: string;
  publisherLocation?: string;
  websiteUrl?: string;
  isbns: { ebook?: string; paperback?: string; hardcover?: string; audiobook?: string };
  disclaimers: { fiction: boolean; moralRights: boolean; aiTrainingProhibited: boolean; allRightsReserved: boolean };
  credits: { coverDesigner?: string; editor?: string; interiorFormatting?: string };
}

const trim = (v?: string): string => (v ?? "").trim();

export function validateIsbn(value: string): boolean {
  const s = value.replace(/[-\s]/g, "");
  if (s.length === 0) return true;
  if (s.length === 10 && /^\d{9}[\dXx]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) {
      const c = s[i];
      const d = c === "X" || c === "x" ? 10 : Number(c);
      sum += d * (10 - i);
    }
    return sum % 11 === 0;
  }
  if (s.length === 13 && /^\d{13}$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += Number(s[i]) * (i % 2 === 0 ? 1 : 3);
    return sum % 10 === 0;
  }
  return false;
}

export function formatIsbn(value: string): string {
  const s = value.replace(/[^0-9a-zA-Z]/g, "");
  if (/^97[89]\d{10}$/.test(s)) {
    return `${s.slice(0, 3)}-${s.slice(3, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12)}`;
  }
  return s;
}

export function generateCopyrightMarkdown(title: string, config: CopyrightConfig): string {
  const lines: string[] = [];
  const d = config.disclaimers;

  lines.push(trim(title) || "Untitled");
  lines.push(`Copyright © ${config.year} by ${trim(config.authorName) || "The Author"}`);

  if (d.allRightsReserved) lines.push("All rights reserved.");
  if (d.moralRights) {
    lines.push("The author asserts the moral right to be identified as the author of this work.");
  }
  if (d.aiTrainingProhibited) {
    lines.push(
      "No part of this publication may be used for training artificial intelligence systems without the express written permission of the copyright holder.",
    );
  }
  if (d.fiction) {
    lines.push(
      "This is a work of fiction. Names, characters, places, and incidents are either products of the author's imagination or used fictitiously. Any resemblance to actual persons, living or dead, or actual events is purely coincidental.",
    );
  }

  const edition = trim(config.edition);
  if (edition) {
    lines.push(edition.toLowerCase().endsWith("edition") ? edition : `${edition} edition`);
  }

  const imprint = trim(config.imprintName);
  if (imprint) {
    const location = trim(config.publisherLocation);
    lines.push(`Published by ${imprint}${location ? `, ${location}` : ""}`);
  }

  const website = trim(config.websiteUrl);
  if (website) lines.push(website);

  const isbnEntries: Array<[string, string | undefined]> = [
    ["eBook", config.isbns.ebook],
    ["Paperback", config.isbns.paperback],
    ["Hardcover", config.isbns.hardcover],
    ["Audiobook", config.isbns.audiobook],
  ];
  for (const [label, raw] of isbnEntries) {
    const v = trim(raw);
    if (v) lines.push(`${label} ISBN: ${formatIsbn(v)}`);
  }

  const cover = trim(config.credits.coverDesigner);
  if (cover) lines.push(`Cover design by ${cover}`);
  const editor = trim(config.credits.editor);
  if (editor) lines.push(`Edited by ${editor}`);
  lines.push(`Interior formatting by ${trim(config.credits.interiorFormatting) || "DovePress"}`);

  return lines.join("\n");
}
