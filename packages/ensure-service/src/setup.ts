// cspell:word bootout

import {getObjectTypedValues, shellQuote, wrapInTry} from '@augment-vir/common';
import {currentOperatingSystem, OperatingSystem, runShellCommand} from '@augment-vir/node';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {homedir, tmpdir, userInfo} from 'node:os';
import {dirname, join} from 'node:path';
import {removeNonInteractiveBashGuard} from './bashrc.js';
import {CliCommand} from './cli-command.js';
import {defaultConfigPath, loadDefaultConfigServices} from './config.js';
import {ensureConfigFile} from './create-config.js';
import {createEnsureServiceCrontab} from './cron.js';
import {
    createEnsureServiceLaunchAgentPath,
    createEnsureServiceLaunchAgentPlist,
    ensureServiceLaunchAgentLabel,
} from './launch-agent.js';
import {findTailscaleOperatorCommand} from './tailscale-operator.js';
import {
    defaultTailscaleKeyFilePath,
    ensureTailscaleKeyFile,
    readTailscaleOauthClient,
} from './tailscale.js';

/**
 * Run the default config file once per minute, through a LaunchAgent on macOS and a cron elsewhere.
 * Creates the config file with no services if it is missing. Also removes non-interactive Bash
 * guards from `~/.bashrc`. When a configured service uses Tailscale Services, it creates the
 * Tailscale key file and reports the Tailscale setup steps left. The schedule runs the globally
 * installed `ensure-service`, which this does not install.
 *
 * @category Main
 * @returns Messages describing what changed and any setup steps left.
 * @throws Error if the default config file is invalid, or the crontab cannot be read.
 */
export async function installEnsureService() {
    const homePath = homedir();
    const didCreateConfig = await ensureConfigFile(defaultConfigPath);
    const isTailscaleUsed = getObjectTypedValues(await loadDefaultConfigServices()).some(
        (service) => service.useTailscaleService,
    );
    const tailscaleSetupMessages = isTailscaleUsed ? await createTailscaleSetupMessages() : [];
    await removeNonInteractiveBashGuard({
        bashrcPath: join(homePath, '.bashrc'),
    });
    const scheduleInstallers: Record<OperatingSystem, typeof installEnsureServiceCron> = {
        [OperatingSystem.Linux]: installEnsureServiceCron,
        [OperatingSystem.Mac]: installEnsureServiceLaunchAgent,
        [OperatingSystem.Windows]: installEnsureServiceCron,
    };
    const didChangeSchedule = await scheduleInstallers[currentOperatingSystem]({
        configPath: defaultConfigPath,
        homePath,
    });

    return [
        ...(didCreateConfig
            ? [
                  `Created ${defaultConfigPath} with no services. Run 'ensure-service ${CliCommand.Init}' in a service's directory to add it.`,
              ]
            : []),
        ...tailscaleSetupMessages,
        didChangeSchedule
            ? 'Configured ensure-service to run once per minute.'
            : 'ensure-service already runs once per minute.',
    ];
}

/**
 * Add the managed ensure-service command and shell environment to the user's crontab.
 *
 * @category Internal
 * @returns Whether the crontab was changed. It is left alone when it already matches.
 */
export async function installEnsureServiceCron({
    configPath,
    homePath,
}: Readonly<{
    configPath: string;
    homePath: string;
}>) {
    return await updateCrontab((currentCrontab) => {
        return createEnsureServiceCrontab({
            configPath,
            currentCrontab,
            homePath,
        });
    });
}

/**
 * Install and load the macOS LaunchAgent from {@link createEnsureServiceLaunchAgentPlist}.
 *
 * @category Internal
 * @returns Whether the LaunchAgent was changed. It is left alone when it already matches and is
 *   loaded.
 */
export async function installEnsureServiceLaunchAgent({
    configPath,
    homePath,
}: Readonly<{
    configPath: string;
    homePath: string;
}>) {
    const plistPath = createEnsureServiceLaunchAgentPath(homePath);
    const plist = createEnsureServiceLaunchAgentPlist({
        configPath,
        homePath,
    });

    const domain = `gui/${userInfo().uid}`;
    const serviceTarget = `${domain}/${ensureServiceLaunchAgentLabel}`;

    if (
        (await wrapInTry(() => readFile(plistPath, 'utf8'), {
            fallbackValue: undefined,
        })) === plist &&
        !(await runShellCommand(`launchctl print ${serviceTarget}`)).error
    ) {
        return false;
    }

    await mkdir(dirname(plistPath), {
        recursive: true,
    });
    await writeFile(plistPath, plist);

    /** Fails when the agent is not loaded yet, which is fine. */
    await runShellCommand(`launchctl bootout ${serviceTarget}`);
    await runShellCommand(`launchctl bootstrap ${domain} ${shellQuote(plistPath)}`, {
        hookUpToConsole: true,
        rejectOnError: true,
    });

    return true;
}

async function updateCrontab(createNewCrontab: (currentCrontab: string) => string) {
    const crontabOutput = await runShellCommand('crontab -l');

    if (crontabOutput.error && !crontabOutput.stderr.includes('no crontab')) {
        throw new Error(`Unable to read the current crontab: ${crontabOutput.stderr}`);
    }

    const currentCrontab = crontabOutput.error ? '' : crontabOutput.stdout;
    const newCrontab = createNewCrontab(currentCrontab);

    if (newCrontab.trim() === currentCrontab.trim()) {
        return false;
    }

    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
    const crontabFilePath = join(temporaryDirectory, 'crontab');

    try {
        await writeFile(crontabFilePath, newCrontab);
        await runShellCommand(
            [
                'crontab',
                shellQuote(crontabFilePath),
            ].join(' '),
            {
                hookUpToConsole: true,
                rejectOnError: true,
            },
        );
    } finally {
        await rm(temporaryDirectory, {
            force: true,
            recursive: true,
        });
    }

    return true;
}

/**
 * Create the Tailscale key file if it's missing and list the setup steps left to use Tailscale
 * Services on this device.
 */
async function createTailscaleSetupMessages() {
    await ensureTailscaleKeyFile(defaultTailscaleKeyFilePath);
    /** An invalid key file still needs filling in, so it gets the same message as an empty one. */
    const tailscaleOauthClient = await wrapInTry(
        () => readTailscaleOauthClient(defaultTailscaleKeyFilePath),
        {
            fallbackValue: undefined,
        },
    );
    const tailscaleOperatorCommand = await findTailscaleOperatorCommand();

    return [
        ...(tailscaleOauthClient
            ? []
            : [
                  `To use Tailscale Services, fill in ${defaultTailscaleKeyFilePath}.`,
              ]),
        ...(tailscaleOperatorCommand
            ? [
                  `To use Tailscale Services on this device, also run '${tailscaleOperatorCommand}' once.`,
              ]
            : []),
    ];
}
