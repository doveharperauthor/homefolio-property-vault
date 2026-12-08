import JSZip from 'jszip';

/** 1x1 PNG. */
export const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export async function zipToFile(zip: JSZip, name: string): Promise<File> {
  const buffer = await zip.generateAsync({ type: 'arraybuffer' });
  return new File([buffer], name, { type: 'application/zip' });
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Word writes a line break inside an attribute as a character reference. A raw
// newline would be normalized to a space by the XML parser.
function escapeXmlAttribute(text: string): string {
  return escapeXml(text).replace(/\n/g, '&#10;');
}

const DOCX_CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const DOCX_PACKAGE_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCX_DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;

function documentXml(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
}

function textParagraph(text: string): string {
  return `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function imageParagraph(altText: string): string {
  const descr = escapeXmlAttribute(altText);
  return (
    '<w:p><w:r><w:drawing>' +
    '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent cx="9525" cy="9525"/>' +
    `<wp:docPr id="1" name="Picture 1" descr="${descr}"/>` +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<pic:nvPicPr><pic:cNvPr id="0" name="image1.png" descr="${descr}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    '<pic:blipFill><a:blip r:embed="rId5" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9525" cy="9525"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
    '</pic:pic></a:graphicData></a:graphic>' +
    '</wp:inline></w:drawing></w:r></w:p>'
  );
}

export async function buildDocx(options: { paragraphs: string[]; imageAltText?: string }): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', DOCX_CONTENT_TYPES);
  zip.file('_rels/.rels', DOCX_PACKAGE_RELS);
  const body = options.paragraphs.map(textParagraph);
  if (options.imageAltText !== undefined) {
    body.push(imageParagraph(options.imageAltText));
    zip.file('word/_rels/document.xml.rels', DOCX_DOCUMENT_RELS);
    zip.file('word/media/image1.png', PNG_1X1_BASE64, { base64: true });
  }
  zip.file('word/document.xml', documentXml(body.join('')));
  return zip.generateAsync({ type: 'arraybuffer' });
}

export const KINDLE_BODY = 'The harbor lights came on one by one as the tide turned.';

/** Kindle Create project folder (unzipped .kpf layout) placed under `prefix`. */
export async function buildKindleCreateProjectZip(prefix: string): Promise<JSZip> {
  const zip = new JSZip();
  zip.file(`${prefix}book.kcb`, JSON.stringify({ title: 'The Harbor' }));
  zip.file(`${prefix}book.docx`, await buildDocx({ paragraphs: ['Chapter One', KINDLE_BODY] }));
  // book.kdf is an SQLite database; the header is enough for name-based routing.
  zip.file(`${prefix}resources/book.kdf`, new TextEncoder().encode('SQLite format 3\u0000'));
  return zip;
}

/** Scrivener 1 package: binary binder.scrivproj and no .scrivx. */
export function buildScrivener1ProjectZip(): JSZip {
  const zip = new JSZip();
  zip.file('MyBook.scriv/binder.scrivproj', new TextEncoder().encode('bplist00\u00d4\u0001\u0002'));
  return zip;
}

export const SCRIVENER_BODY = 'The lighthouse keeper climbed the stairs.';

function pngHex(): string {
  return Array.from(atob(PNG_1X1_BASE64), (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
}

/** Scrivener 3 project with one chapter whose RTF embeds a PNG. */
export async function buildScrivener3ProjectWithImage(): Promise<File> {
  const draftId = '1F0B8C2E-6A4D-4E3B-9C71-2D5E8A9B0C11';
  const chapterId = '8B9C2E1A-4F3D-4C2B-9A7E-1D2F3A4B5C6D';
  const researchId = '3C4D5E6F-7A8B-4C9D-8E0F-1A2B3C4D5E6F';
  const trashId = '9E8D7C6B-5A4F-4E3D-8C2B-1A0F9E8D7C6B';
  const stamp = 'Created="2024-03-01 09:00:00 +0000" Modified="2024-03-01 09:00:00 +0000"';
  const scrivx = `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Template="" Version="2.0" Identifier="4A5B6C7D-8E9F-4A0B-9C1D-2E3F4A5B6C7D" Creator="SCRMAC-3.3.1-16094" Device="Mac" Author="">
    <Binder>
        <BinderItem UUID="${draftId}" Type="DraftFolder" ${stamp}>
            <Title>Manuscript</Title>
            <Children>
                <BinderItem UUID="${chapterId}" Type="Text" ${stamp}>
                    <Title>Chapter One</Title>
                    <MetaData>
                        <IncludeInCompile>Yes</IncludeInCompile>
                    </MetaData>
                    <TextSettings>
                        <TextSelection>0,0</TextSelection>
                    </TextSettings>
                </BinderItem>
            </Children>
        </BinderItem>
        <BinderItem UUID="${researchId}" Type="ResearchFolder" ${stamp}>
            <Title>Research</Title>
        </BinderItem>
        <BinderItem UUID="${trashId}" Type="TrashFolder" ${stamp}>
            <Title>Trash</Title>
        </BinderItem>
    </Binder>
</ScrivenerProject>`;
  const rtf = String.raw`{\rtf1\ansi\ansicpg1252\cocoartf2709
\cocoatextscaling0\cocoaplatform0{\fonttbl\f0\fnil\fcharset0 Palatino-Roman;}
{\colortbl;\red255\green255\blue255;}
\pard\tx360\sl264\slmult1\pardirnatural\partightenfactor0

\f0\fs26 \cf0 ${SCRIVENER_BODY}\
{\pict\pngblip\picw1\pich1\picwgoal20\pichgoal20
${pngHex()}}\
}`;
  const zip = new JSZip();
  zip.file('MyBook.scriv/MyBook.scrivx', scrivx);
  zip.file(`MyBook.scriv/Files/Data/${chapterId}/content.rtf`, rtf);
  return zipToFile(zip, 'MyBook.zip');
}
