import {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	INode,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';
import {
	checkSiteId,
	errorText,
	jsonParam,
	loadOptions,
	Param,
	siteOptions,
	teslemetryRequest,
	toNodeError,
} from '../shared';

type Metadata = { energy_sites?: Record<string, { paired?: boolean | null }> };

// Signed gateway commands: Teslemetry's key must be verified on the gateway.
const PAIRED_OPERATIONS = [
	'cancelBackupEvent',
	'checkForUpdate',
	'checkForUpdateUrgency',
	'checkInternet',
	'dispatchBatteryPower',
	'getBackupEvents',
	'getCellularInfo',
	'getConfig',
	'getConfigJson',
	'getDeviceCert',
	'resumeBatteryOperation',
	'scanWifi',
	'scheduleBackupEvent',
	'setConfigJson',
	'setIslandMode',
];

/**
 * The error for power limits the gateway did not store, which the API answers
 * with HTTP 200 and `applied: false` beside the values the gateway holds.
 */
function limitsNotApplied(node: INode, result: IDataObject, itemIndex: number): NodeOperationError | undefined {
	const response = result.response as IDataObject | undefined;
	if (response?.applied !== false) return undefined;
	return new NodeOperationError(node, 'The gateway did not apply all of the power limits', {
		description: `Run Get Config File to check the limits before trying again. The gateway answered: ${JSON.stringify(response)}`,
		itemIndex,
	});
}

// Tesla's TEGSetIslandModeResult values that mean the gateway refused.
const ISLAND_REFUSALS = [
	{ code: 2, name: 'REJECTED_NOT_READY_FOR_ISLANDING', reason: 'not ready' },
	{ code: 3, name: 'REJECTED_LOAD_DROP_EXPECTED', reason: 'load drop expected' },
	{ code: 4, name: 'REJECTED_LOW_ENERGY', reason: 'low energy' },
	{ code: 5, name: 'REJECTED_EXCESSIVE_SOLAR', reason: 'excessive solar' },
];

/**
 * The error for an island mode the gateway refused, which the API answers with
 * HTTP 200. The result may be the enum's number, its full name or its name
 * without the enum's prefix.
 */
function islandModeRefused(node: INode, result: IDataObject, itemIndex: number): NodeOperationError | undefined {
	const answer = (result.response as IDataObject | undefined)?.result;
	const name = typeof answer === 'string' ? answer.replace(/^TEG_SET_ISLAND_MODE_RESULT_/, '') : undefined;
	const refusal = ISLAND_REFUSALS.find((known) => known.code === answer || known.name === name);
	if (!refusal) return undefined;
	return new NodeOperationError(node, `The gateway refused to change the island mode: ${refusal.reason}`, {
		description: `The gateway answered ${refusal.name}.`,
		itemIndex,
	});
}

// Operations whose HTTP 200 answer can still say the gateway did not do it.
const ANSWER_CHECKS: Record<string, typeof limitsNotApplied> = {
	setConfigJson: limitsNotApplied,
	setIslandMode: islandModeRefused,
};

type SiteInfo = { response?: { tariff_id?: unknown; tariff_content?: unknown; tariff_content_v2?: unknown } };

// Each operation's request, relative to /api/1/energy_sites/{id}/.
const OPERATIONS: Record<
	string,
	(param: Param) => { method: IHttpRequestMethods; path: string; body?: IDataObject }
> = {
	getLiveStatus: () => ({ method: 'GET', path: 'live_status' }),
	getSiteInfo: () => ({ method: 'GET', path: 'site_info' }),
	setBackupReserve: (param) => ({
		method: 'POST',
		path: 'backup',
		body: { backup_reserve_percent: param('backup_reserve_percent') },
	}),
	setOperationMode: (param) => ({
		method: 'POST',
		path: 'operation',
		body: { default_real_mode: param('default_real_mode') },
	}),
	setStormMode: (param) => ({ method: 'POST', path: 'storm_mode', body: { enabled: param('enabled') } }),
	gridImportExport: (param) => ({
		method: 'POST',
		path: 'grid_import_export',
		body: {
			customer_preferred_export_rule: param('customer_preferred_export_rule'),
			disallow_charge_from_grid_with_solar_installed: param('disallow_charge_from_grid_with_solar_installed'),
		},
	}),
	setOffGridVehicleChargingReserve: (param) => ({
		method: 'POST',
		path: 'off_grid_vehicle_charging_reserve',
		body: { off_grid_vehicle_charging_reserve_percent: param('off_grid_vehicle_charging_reserve_percent') },
	}),
	dispatchBatteryPower: (param) => ({
		method: 'POST',
		path: 'command/dispatch_battery_power',
		body: { power_watts: param('power_watts'), duration_seconds: param('duration_seconds') },
	}),
	resumeBatteryOperation: () => ({ method: 'POST', path: 'command/resume_battery_operation' }),
	setConfigJson: (param) => ({
		method: 'POST',
		path: 'command/config_json',
		body: param('power_limits') as IDataObject,
	}),
	setTimeOfUseSettings: (param) => ({
		method: 'POST',
		path: 'time_of_use_settings',
		body: { tou_settings: { tariff_content_v2: jsonParam(param, 'tariff_content_v2') } },
	}),
	scheduleBackupEvent: (param) => {
		const { start_time, ...options } = param('backup_options') as IDataObject;
		return {
			method: 'POST',
			path: 'command/schedule_backup_event',
			body: {
				scheduling_info: {
					duration_seconds: param('backup_duration_seconds'),
					...options,
					...(start_time ? { start_time } : {}),
				},
			},
		};
	},
	cancelBackupEvent: () => ({ method: 'POST', path: 'command/cancel_backup_event' }),
	getBackupEvents: () => ({ method: 'GET', path: 'command/backup_events' }),
	getPrograms: () => ({ method: 'GET', path: 'programs' }),
	getAuthorizedClients: () => ({ method: 'GET', path: 'command/authorized_clients' }),
	getCellularInfo: () => ({ method: 'GET', path: 'command/cellular_info' }),
	checkForUpdate: () => ({ method: 'GET', path: 'command/check_for_update' }),
	checkForUpdateUrgency: () => ({ method: 'GET', path: 'command/check_for_update_urgency' }),
	checkInternet: () => ({ method: 'GET', path: 'command/check_internet' }),
	getConfig: () => ({ method: 'GET', path: 'command/config' }),
	getConfigJson: () => ({ method: 'GET', path: 'command/config_json' }),
	getDeviceCert: () => ({ method: 'GET', path: 'command/device_cert' }),
	getNetworkingStatus: () => ({ method: 'GET', path: 'command/networking_status' }),
	getSignedCommandsPublicKey: () => ({ method: 'GET', path: 'command/signed_commands_public_key' }),
	getSystemInfo: () => ({ method: 'GET', path: 'command/system_info' }),
	scanWifi: () => ({ method: 'GET', path: 'command/wifi_scan' }),
	setIslandMode: (param) => {
		const mode = param('island_mode');
		// Some gateways only open the grid contactor when forced.
		return { method: 'POST', path: 'command/set_island_mode', body: mode === 6 ? { mode, force: true } : { mode } };
	},
};

export class TeslemetryEnergy implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Teslemetry Energy',
		name: 'teslemetryEnergy',
		icon: 'file:teslemetryEnergy.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Interact with Teslemetry Energy API',
		defaults: {
			name: 'Teslemetry Energy',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [
			{
				name: 'teslemetryApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Site Name or ID',
				name: 'siteId',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getSites',
					loadOptionsDependsOn: ['operation'],
				},
				default: '',
				required: true,
				description: 'Energy Site ID. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Backup Event', value: 'backupEvent', description: 'Schedule, cancel and list backup events' },
					{ name: 'Gateway', value: 'gateway', description: 'System, network, firmware and configuration details' },
					{
						name: 'Setting',
						value: 'settings',
						description:
							'Backup reserve, operation mode, storm mode, grid rules and limits, tariff, battery dispatch and island mode',
					},
					{ name: 'Status', value: 'status', description: 'Live status, site information, tariff and programs' },
				],
				default: 'status',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['status'],
					},
				},
				options: [
					{
						name: 'Get Live Status',
						value: 'getLiveStatus',
						action: 'Get live status',
					},
					{
						name: 'Get Programs',
						value: 'getPrograms',
						action: 'Get the site programs',
					},
					{
						name: 'Get Site Info',
						value: 'getSiteInfo',
						action: 'Get site info',
					},
					{
						name: 'Get Tariff',
						value: 'getTariff',
						action: 'Get tariff TOU rates',
					},
				],
				default: 'getLiveStatus',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['settings'],
					},
				},
				options: [
					{
						name: 'Dispatch Battery Power',
						value: 'dispatchBatteryPower',
						action: 'Dispatch battery power',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Resume Battery Operation',
						value: 'resumeBatteryOperation',
						action: 'Resume normal battery operation',
						description: "End a battery power dispatch early. Lists only sites with Teslemetry's key verified on the gateway.",
					},
					{
						name: 'Set Backup Reserve',
						value: 'setBackupReserve',
						action: 'Set backup reserve percentage',
					},
					{
						name: 'Set Gateway Power Limits',
						value: 'setConfigJson',
						action: 'Set grid import and export limits',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Set Grid Import/Export',
						value: 'gridImportExport',
						action: 'Set grid import export rules',
					},
					{
						name: 'Set Island Mode',
						value: 'setIslandMode',
						action: 'Go off grid or reconnect to the grid',
						description:
							"Going off-grid runs the home from the battery until reconnected. Lists only sites with Teslemetry's key verified on the gateway.",
					},
					{
						name: 'Set Off-Grid Charge Reserve',
						value: 'setOffGridVehicleChargingReserve',
						action: 'Set off grid vehicle charging reserve',
					},
					{
						name: 'Set Operation Mode',
						value: 'setOperationMode',
						action: 'Set operation mode',
					},
					{
						name: 'Set Storm Mode',
						value: 'setStormMode',
						action: 'Set storm mode',
					},
					{
						name: 'Set Time-of-Use Tariff',
						value: 'setTimeOfUseSettings',
						action: 'Set the time of use tariff',
					},
				],
				default: 'setBackupReserve',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: { resource: ['backupEvent'] },
				},
				options: [
					{
						name: 'Cancel',
						value: 'cancelBackupEvent',
						action: 'Cancel the scheduled backup event',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Get Many',
						value: 'getBackupEvents',
						action: 'Get backup events',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Schedule',
						value: 'scheduleBackupEvent',
						action: 'Schedule a backup event',
						description: "The Powerwall enters backup mode for the time you set. Lists only sites with Teslemetry's key verified on the gateway.",
					},
				],
				default: 'getBackupEvents',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: { resource: ['gateway'] },
				},
				options: [
					{
						name: 'Check for Update',
						value: 'checkForUpdate',
						action: 'Check for a gateway firmware update',
						description: "Only checks; it never downloads or installs an update. Lists only sites with Teslemetry's key verified on the gateway.",
					},
					{
						name: 'Check Internet',
						value: 'checkInternet',
						action: 'Check the gateway internet connection',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Check Update Urgency',
						value: 'checkForUpdateUrgency',
						action: 'Check how urgent a gateway update is',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Get Authorized Clients',
						value: 'getAuthorizedClients',
						action: 'Get the clients authorized on the gateway',
					},
					{
						name: 'Get Cellular Info',
						value: 'getCellularInfo',
						action: 'Get cellular modem information',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Get Config',
						value: 'getConfig',
						action: 'Get the gateway configuration',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Get Config File',
						value: 'getConfigJson',
						action: 'Get the gateway config json file',
						description: "Includes the grid import and export limits. Lists only sites with Teslemetry's key verified on the gateway.",
					},
					{
						name: 'Get Device Certificate',
						value: 'getDeviceCert',
						action: 'Get the device certificate',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
					{
						name: 'Get Networking Status',
						value: 'getNetworkingStatus',
						action: 'Get networking status',
					},
					{
						name: 'Get Signed Commands Public Key',
						value: 'getSignedCommandsPublicKey',
						action: 'Get the signed commands public key',
					},
					{
						name: 'Get System Info',
						value: 'getSystemInfo',
						action: 'Get system information',
					},
					{
						name: 'Scan Wi-Fi',
						value: 'scanWifi',
						action: 'Scan for wi fi networks',
						description: "Lists only sites with Teslemetry's key verified on the gateway",
					},
				],
				default: 'getSystemInfo',
			},
			// Params
			{
				displayName: 'Backup Reserve (%)',
				name: 'backup_reserve_percent',
				type: 'number',
				default: 20,
				typeOptions: { maxValue: 100, minValue: 0 },
				displayOptions: {
					show: {
						operation: ['setBackupReserve'],
					},
				},
			},
			{
				displayName: 'Mode',
				name: 'default_real_mode',
				type: 'options',
				options: [
					{ name: 'Self Consumption', value: 'self_consumption' },
					{ name: 'Backup', value: 'backup' },
					{ name: 'Autonomous', value: 'autonomous' },
				],
				default: 'autonomous',
				displayOptions: {
					show: {
						operation: ['setOperationMode'],
					},
				},
			},
			{
				displayName: 'Enabled',
				name: 'enabled',
				type: 'boolean',
				default: true,
				displayOptions: {
					show: {
						operation: ['setStormMode'],
					},
				},
			},
			{
				displayName: 'Export Rule',
				name: 'customer_preferred_export_rule',
				type: 'options',
				options: [
					{ name: 'Battery OK', value: 'battery_ok' },
					{ name: 'PV Only', value: 'pv_only' },
					{ name: 'Never', value: 'never' },
				],
				default: 'battery_ok',
				displayOptions: {
					show: {
						operation: ['gridImportExport'],
					},
				},
			},
			{
				displayName: 'Disallow Charge From Grid',
				name: 'disallow_charge_from_grid_with_solar_installed',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						operation: ['gridImportExport'],
					},
				},
			},
			{
				displayName: 'Power (W)',
				name: 'power_watts',
				type: 'number',
				default: 0,
				typeOptions: { maxValue: 100000, minValue: -100000 },
				description:
					'Battery power in watts: positive discharges the battery, negative charges it. Starting a new dispatch replaces the previous one.',
				displayOptions: {
					show: {
						operation: ['dispatchBatteryPower'],
					},
				},
			},
			{
				displayName: 'Duration (Seconds)',
				name: 'duration_seconds',
				type: 'number',
				default: 3600,
				typeOptions: { maxValue: 86400, minValue: 1, numberPrecision: 0 },
				description: 'How long to dispatch for. When it ends, the battery returns to normal operation by itself.',
				displayOptions: {
					show: {
						operation: ['dispatchBatteryPower'],
					},
				},
			},
			{
				displayName: 'Island Mode',
				name: 'island_mode',
				type: 'options',
				options: [
					{
						name: 'Go Off-Grid',
						value: 6,
						description: 'Disconnect from the grid. The whole home runs from the battery until you reconnect.',
					},
					{ name: 'Reconnect to Grid', value: 1 },
				],
				default: 1,
				description:
					'The node fails with the reason when the gateway refuses, for example because the battery is low. Check island_status from Get Live Status afterwards.',
				displayOptions: {
					show: {
						operation: ['setIslandMode'],
					},
				},
			},
			{
				displayName: 'Off-Grid Reserve (%)',
				name: 'off_grid_vehicle_charging_reserve_percent',
				type: 'number',
				default: 20,
				typeOptions: { maxValue: 100, minValue: 0 },
				displayOptions: {
					show: {
						operation: ['setOffGridVehicleChargingReserve'],
					},
				},
			},
			{
				displayName: 'Duration (Seconds)',
				name: 'backup_duration_seconds',
				type: 'number',
				typeOptions: { minValue: 0, numberPrecision: 0 },
				default: 3600,
				required: true,
				description: 'How long the backup event lasts',
				displayOptions: {
					show: { operation: ['scheduleBackupEvent'] },
				},
			},
			{
				displayName: 'Options',
				name: 'backup_options',
				type: 'collection',
				options: [
					{
						displayName: 'Priority',
						name: 'priority',
						type: 'number',
						typeOptions: { minValue: 0, numberPrecision: 0 },
						default: 0,
						description: 'Priority level of the backup event',
					},
					{
						displayName: 'Start Time',
						name: 'start_time',
						type: 'string',
						default: '',
						placeholder: '2026-01-31T18:00:00Z',
						description:
							'When the backup event starts, as an ISO 8601 time with its time zone. An expression such as {{ $now.plus({ hours: 1 }) }} works too.',
					},
				],
				default: {  },
				placeholder: 'Add option',
				displayOptions: {
					show: { operation: ['scheduleBackupEvent'] },
				},
			},
			{
				displayName: 'Power Limits',
				name: 'power_limits',
				type: 'collection',
				options: [
					{
						displayName: 'Allow Solar Curtailment',
						name: 'on_grid_solar_curtailment_enabled',
						type: 'boolean',
						default: true,
						description: 'Whether the gateway may curtail solar while on grid to hold the export limit',
					},
					{
						displayName: 'Export Limit (kW)',
						name: 'min_site_meter_power_ac',
						type: 'number',
						typeOptions: { maxValue: 0, minValue: -1000 },
						default: 0,
						description: 'A negative number: -5 lets the site export at most 5 kW',
					},
					{
						displayName: 'Import Limit (kW)',
						name: 'max_site_meter_power_ac',
						type: 'number',
						typeOptions: { maxValue: 1000, minValue: 0 },
						default: 100,
					},
				],
				default: {  },
				placeholder: 'Add Limit',
				description: 'Add at least one. Settings you do not add stay as they are.',
				displayOptions: {
					show: { operation: ['setConfigJson'] },
				},
			},
			{
				displayName: 'Tariff (JSON)',
				name: 'tariff_content_v2',
				type: 'json',
				default: '',
				required: true,
				description: "The tariff in Tesla's tariff_content_v2 format, as Get Tariff returns it",
				displayOptions: {
					show: { operation: ['setTimeOfUseSettings'] },
				},
			},
		],
	};

	methods = {
		loadOptions: {
			async getSites(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return loadOptions(this, async () => {
					const sites = await siteOptions(this);
					if (!PAIRED_OPERATIONS.includes(this.getCurrentNodeParameter('operation') as string)) return sites;
					const { energy_sites } = await teslemetryRequest<Metadata>(this, 'GET', '/api/metadata');
					return sites.filter((site) => energy_sites?.[String(site.value)]?.paired === true);
				});
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const operation = this.getNodeParameter('operation', itemIndex) as string;
				const siteId = checkSiteId(this.getNode(), this.getNodeParameter('siteId', itemIndex) as number, itemIndex);
				const base = `/api/1/energy_sites/${siteId}/`;

				let result: IDataObject;
				if (operation === 'getTariff') {
					// The tariff has no endpoint of its own; it is part of site_info.
					const { response } = await teslemetryRequest<SiteInfo>(this, 'GET', `${base}site_info`, {
						itemIndex,
					});
					result = {
						response: {
							tariff_id: response?.tariff_id,
							tariff_content: response?.tariff_content,
							tariff_content_v2: response?.tariff_content_v2,
						},
					};
				} else {
					const build = OPERATIONS[operation];
					if (!build) {
						throw new NodeOperationError(this.getNode(), `Unknown operation: ${operation}`, { itemIndex });
					}
					const { method, path, body } = build(
						(name) => this.getNodeParameter(name, itemIndex) as IDataObject[string],
					);
					result = await teslemetryRequest(this, method, `${base}${path}`, { body, itemIndex });
					const failure = ANSWER_CHECKS[operation]?.(this.getNode(), result, itemIndex);
					if (failure) throw failure;
				}
				returnData.push({ json: result, pairedItem: { item: itemIndex } });
			} catch (error: unknown) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: errorText(error) }, pairedItem: { item: itemIndex } });
					continue;
				}
				throw toNodeError(this.getNode(), error, itemIndex);
			}
		}
		return [returnData];
	}
}
