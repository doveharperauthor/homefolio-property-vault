import type { NarrativeBlock } from '../narrativeBlocks';
import type { ThemeSettings } from '../types';
import { InlineText } from './InlineMarkdown';

interface NarrativeElementProps {
  block: NarrativeBlock;
  theme: ThemeSettings;
}

export function VerseBlock({ block, theme }: NarrativeElementProps) {
  if (block.kind !== 'verse') return null;

  const stanzas = block.stanzas?.length ? block.stanzas : [block.lines ?? []];

  return (
    <div
      style={{
        textAlign: 'center',
        fontFamily: theme.bodyFont,
        color: theme.textColor,
        fontSize: theme.bodyFontSize,
      }}
    >
      <div style={{ display: 'inline-block', textAlign: 'left', margin: '1.5em auto' }}>
        {stanzas.map((stanza, stanzaIndex) => (
          <div key={stanzaIndex} style={{ marginBottom: '0.8em' }}>
            {stanza.map((line, lineIndex) => (
              <div
                key={lineIndex}
                style={{
                  whiteSpace: 'pre-wrap',
                  paddingLeft: '2em',
                  textIndent: '-2em',
                }}
              >
                <InlineText text={line} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function LetterBlock({ block, theme }: NarrativeElementProps) {
  if (block.kind !== 'letter') return null;

  const lastIndex = block.paragraphs.length - 1;

  return (
    <div
      style={{
        margin: '1.8em 2em',
        padding: '1.2em 1.5em',
        borderLeft: `2px solid ${theme.textColor}`,
        fontSize: `calc(${theme.bodyFontSize}px * 0.95)`,
        lineHeight: 1.45,
        fontStyle: 'italic',
        fontFamily: theme.bodyFont,
        color: theme.textColor,
      }}
    >
      {block.paragraphs.map((paragraph, index) => (
        <p
          key={index}
          style={{
            margin: 0,
            marginBottom: index === lastIndex ? 0 : '0.75em',
          }}
        >
          <InlineText text={paragraph} />
        </p>
      ))}
    </div>
  );
}

export function ChatBlock({ block, theme }: NarrativeElementProps) {
  if (block.kind !== 'chat') return null;

  return (
    <div
      style={{
        margin: '1.5em auto',
        maxWidth: '85%',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.6em',
        fontFamily: theme.bodyFont,
        color: theme.textColor,
      }}
    >
      {block.messages.map((message, index) => {
        const isRight = message.sender === 'right';

        return (
          <div
            key={index}
            style={{
              fontSize: `${theme.bodyFontSize * 0.85}px`,
              padding: '0.5em 0.8em',
              maxWidth: '75%',
              borderRadius: '0px',
              wordBreak: 'break-word',
              alignSelf: isRight ? 'flex-end' : 'flex-start',
              background: isRight ? theme.textColor : 'transparent',
              color: isRight ? theme.backgroundColor : theme.textColor,
              border: `1.5px solid ${theme.textColor}`,
            }}
          >
            <InlineText text={message.text} />
          </div>
        );
      })}
    </div>
  );
}

export function CodeBlock({ block, theme }: NarrativeElementProps) {
  if (block.kind !== 'code') return null;

  return (
    <pre
      style={{
        margin: '1.5em 0',
        padding: '0.7em 0.9em',
        border: `1px solid ${theme.textColor}`,
        color: theme.textColor,
        background: 'transparent',
        fontFamily: '"Courier New", Courier, monospace',
        fontSize: `${theme.bodyFontSize * 0.85}px`,
        lineHeight: 1.4,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        textAlign: 'left',
        textIndent: 0,
      }}
    >
      {block.text}
    </pre>
  );
}

export function BlockquoteBlock({ block, theme }: NarrativeElementProps) {
  if (block.kind !== 'blockquote') return null;

  return (
    <div
      style={{
        margin: '1.5em 2em',
        paddingLeft: '1.2em',
        borderLeft: `2px solid ${theme.textColor}33`,
        fontStyle: 'italic',
        lineHeight: 1.5,
        fontFamily: theme.bodyFont,
        color: theme.textColor,
      }}
    >
      {block.text.split('\n').map((line, index) => (
        <p key={index} style={{ margin: 0 }}>
          <InlineText text={line} />
        </p>
      ))}
      {block.attribution ? (
        <p
          style={{
            margin: 0,
            textAlign: 'right',
            fontSize: `${theme.bodyFontSize * 0.85}px`,
            fontStyle: 'normal',
            fontVariant: 'small-caps',
            marginTop: '0.5em',
          }}
        >
          — {block.attribution}
        </p>
      ) : null}
    </div>
  );
}
