import {join} from 'node:path';
import {createEnsureServiceCommand, type createEnsureServiceCrontab} from './cron.js';

/**
 * Label of the macOS LaunchAgent that runs ensure-service once per minute.
 *
 * @category Internal
 */
export const ensureServiceLaunchAgentLabel = 'com.electrovir.ensure-service';

/**
 * Path of the plist for {@link ensureServiceLaunchAgentLabel} in the user's LaunchAgents directory.
 *
 * @category Internal
 */
export function createEnsureServiceLaunchAgentPath(homePath: string) {
    return join(homePath, 'Library', 'LaunchAgents', `${ensureServiceLaunchAgentLabel}.plist`);
}

/**
 * Create the plist of a LaunchAgent that runs ensure-service once per minute in bash with
 * `~/.bashrc` loaded, the same way the cron entry from {@link createEnsureServiceCrontab} does. A
 * LaunchAgent runs in the user's login session, so services it starts can read the login keychain,
 * which a cron job cannot.
 *
 * @category Internal
 */
export function createEnsureServiceLaunchAgentPlist({
    configPath,
    homePath,
}: Readonly<{
    configPath: string;
    homePath: string;
}>) {
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '<dict>',
        '    <key>Label</key>',
        `    <string>${ensureServiceLaunchAgentLabel}</string>`,
        '    <key>ProgramArguments</key>',
        '    <array>',
        '        <string>/bin/bash</string>',
        '        <string>-c</string>',
        `        <string>${escapeXml(createEnsureServiceCommand(configPath))}</string>`,
        '    </array>',
        '    <key>EnvironmentVariables</key>',
        '    <dict>',
        '        <key>BASH_ENV</key>',
        `        <string>${escapeXml(join(homePath, '.bashrc'))}</string>`,
        '    </dict>',
        '    <key>StartInterval</key>',
        '    <integer>60</integer>',
        '</dict>',
        '</plist>',
        '',
    ].join('\n');
}

function escapeXml(text: string) {
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
