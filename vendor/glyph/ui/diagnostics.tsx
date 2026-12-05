// Vendored from Glyph (packages/ui/src/diagnostics/diagnostics.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text } from 'ink';
import { useGlyph } from '@glyph/core';
import { Spinner } from './spinner';

export type CheckStatus = 'pending' | 'running' | 'pass' | 'warn' | 'fail';

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: CheckStatus;
  /** Result detail, e.g. "22.18.0" or "not found". */
  detail?: string;
  /** How to fix a warning or failure. */
  fix?: string;
}

export interface DiagnosticsProps {
  checks: DiagnosticCheck[];
  title?: string;
}

/**
 * A health check report — the `doctor` screen. Checks resolve one by one,
 * warnings and failures carry a suggested fix, and a summary sits at the end.
 */
export function Diagnostics({ checks, title = 'Diagnostics' }: DiagnosticsProps) {
  const { theme, glyphs } = useGlyph();
  const count = (s: CheckStatus) => checks.filter((c) => c.status === s).length;
  const done = checks.every((c) => c.status !== 'pending' && c.status !== 'running');
  const icon = (s: CheckStatus) =>
    s === 'pass' ? (
      <Text color={theme.colors.success}>{glyphs.tick}</Text>
    ) : s === 'warn' ? (
      <Text color={theme.colors.warning}>{glyphs.warning}</Text>
    ) : s === 'fail' ? (
      <Text color={theme.colors.danger}>{glyphs.cross}</Text>
    ) : (
      <Text color={theme.colors.subtle}>{glyphs.circle}</Text>
    );

  return (
    <Box flexDirection="column" flexGrow={1} minWidth={0}>
      <Text color={theme.colors.highlight} bold>
        {title}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {checks.map((c) => (
          <Box key={c.id} flexDirection="column">
            {c.status === 'running' ? (
              <Spinner label={c.label} shimmer />
            ) : (
              <Text wrap="truncate-end">
                {icon(c.status)}{' '}
                <Text color={c.status === 'pending' ? theme.colors.subtle : theme.colors.fg}>{c.label}</Text>
                {c.detail && (
                  <Text color={c.status === 'fail' ? theme.colors.danger : c.status === 'warn' ? theme.colors.warning : theme.colors.muted}>
                    {`  ${c.detail}`}
                  </Text>
                )}
              </Text>
            )}
            {c.fix && (c.status === 'warn' || c.status === 'fail') && (
              <Box paddingLeft={2}>
                <Text color={theme.colors.subtle} wrap="truncate-end">
                  {glyphs.branch} <Text color={theme.colors.muted}>fix:</Text> <Text color={theme.colors.info}>{c.fix}</Text>
                </Text>
              </Box>
            )}
          </Box>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text wrap="truncate-end">
          {done ? (
            <Text>
              <Text color={theme.colors.success}>{count('pass')} passed</Text>
              {count('warn') > 0 && <Text color={theme.colors.warning}>{`  ${glyphs.separator}  ${count('warn')} warning${count('warn') > 1 ? 's' : ''}`}</Text>}
              {count('fail') > 0 && <Text color={theme.colors.danger}>{`  ${glyphs.separator}  ${count('fail')} failed`}</Text>}
            </Text>
          ) : (
            <Text color={theme.colors.subtle}>
              Running {checks.length - count('pending')}/{checks.length} checks{glyphs.ellipsis}
            </Text>
          )}
        </Text>
      </Box>
    </Box>
  );
}
