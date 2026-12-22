/**
 * Commands accepted as the first argument of the `ensure-service` CLI.
 *
 * @category Internal
 */
export enum CliCommand {
    /** Check every service in the given config file once, restarting the unhealthy ones. */
    Ensure = 'ensure',
    /** Add the current directory to the default config file, then do {@link CliCommand.Install}. */
    Init = 'init',
    /** Schedule {@link CliCommand.Ensure} of the default config file once per minute. */
    Install = 'install',
    /** List every service in the default config file with its processes or health. */
    List = 'list',
    /** Restart services from the default config file, even healthy ones. */
    Restart = 'restart',
    /** Show the default config file in the file explorer. */
    Config = 'config',
}
