import {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';
import {
	checkVin,
	commandFailure,
	errorText,
	jsonParam,
	loadOptions,
	Param,
	teslemetryRequest,
	toNodeError,
	vehicleOptions,
} from '../shared';

// The API numbers seats; the node offers their names.
const FRONT_SEATS: Record<string, number> = { front_left: 1, front_right: 2 };
const ALL_SEATS: Record<string, number> = {
	front_left: 0,
	front_right: 1,
	rear_left: 2,
	rear_center: 4,
	rear_right: 5,
};

type VehicleRequest = { method: IHttpRequestMethods; path: string; body?: IDataObject; qs?: IDataObject };

/** A signed vehicle command at command/<name>, with an optional JSON body. */
const command =
	(name: string, body?: (param: Param) => IDataObject) =>
	(param: Param): VehicleRequest => ({ method: 'POST', path: `command/${name}`, body: body?.(param) });

/** A Teslemetry custom command at custom_command/<name>, with an optional JSON body. */
const customCommand =
	(name: string, body?: (param: Param) => IDataObject) =>
	(param: Param): VehicleRequest => ({ method: 'POST', path: `custom_command/${name}`, body: body?.(param) });

/** A PIN as text: an expression can hand over a number, which the API refuses. */
const pinText = (value: unknown): string => String(value ?? '');
const optionalPin = (param: Param): string => pinText((param('pin_options') as IDataObject).pin);

// Each operation's request, relative to /api/1/vehicles/{vin}/.
const OPERATIONS: Record<string, (param: Param) => VehicleRequest> = {
	vehicleData: () => ({ method: 'GET', path: 'vehicle_data', qs: { use_cache: true } }),
	wakeUp: () => ({ method: 'POST', path: 'wake_up' }),
	flashLights: command('flash_lights'),
	honkHorn: command('honk_horn'),
	lockDoors: command('door_lock'),
	unlockDoors: command('door_unlock'),
	remoteStart: command('remote_start_drive'),
	actuateTrunk: command('actuate_trunk', (param) => ({ which_trunk: param('which_trunk') })),
	startAutoConditioning: command('auto_conditioning_start'),
	stopAutoConditioning: command('auto_conditioning_stop'),
	setTemps: command('set_temps', (param) => ({
		driver_temp: param('driver_temp'),
		passenger_temp: param('passenger_temp'),
	})),
	setSeatHeater: command('remote_seat_heater_request', (param) => ({
		heater: ALL_SEATS[param('heater') as string],
		level: param('level'),
	})),
	setSteeringWheelHeater: command('remote_steering_wheel_heater_request', (param) => ({ on: param('on') })),
	startCharging: command('charge_start'),
	stopCharging: command('charge_stop'),
	openChargePort: command('charge_port_door_open'),
	closeChargePort: command('charge_port_door_close'),
	setChargeLimit: command('set_charge_limit', (param) => ({ percent: param('percent') })),
	setChargingAmps: command('set_charging_amps', (param) => ({ charging_amps: param('charging_amps') })),
	setSentryMode: command('set_sentry_mode', (param) => ({ on: param('on') })),
	triggerHomelink: command('trigger_homelink', (param) => ({ lat: param('lat'), lon: param('lon') })),
	navigationRequest: command('navigation_request', (param) => ({ value: param('value') })),
	setSeatCooler: command('remote_seat_cooler_request', (param) => ({
		seat_position: FRONT_SEATS[param('front_seat_position') as string],
		seat_cooler_level: param('seat_cooler_level'),
	})),
	setAutoSeatClimate: command('remote_auto_seat_climate_request', (param) => ({
		auto_seat_position: FRONT_SEATS[param('front_seat_position') as string],
		auto_climate_on: param('auto_climate_on'),
	})),
	setAutoSteeringWheelHeat: command('remote_auto_steering_wheel_heat_climate_request', (param) => ({
		on: param('auto_climate_on'),
	})),
	setSteeringWheelHeatLevel: command('remote_steering_wheel_heat_level_request', (param) => ({
		level: param('steering_wheel_heat_level'),
	})),
	setCabinOverheatProtection: command('set_cabin_overheat_protection', (param) => ({
		on: param('auto_climate_on'),
		fan_only: param('fan_only'),
	})),
	setCopTemp: command('set_cop_temp', (param) => ({ cop_temp: param('cop_temp') })),
	setClimateKeeperMode: command('set_climate_keeper_mode', (param) => ({
		climate_keeper_mode: param('climate_keeper_mode'),
	})),
	setBioweaponDefenseMode: command('set_bioweapon_mode', (param) => ({
		on: param('auto_climate_on'),
		manual_override: param('manual_override'),
	})),
	setPreconditioningMax: command('set_preconditioning_max', (param) => ({
		on: param('auto_climate_on'),
		manual_override: param('manual_override'),
	})),
	windowControl: command('window_control', (param) => ({
		command: param('window_command'),
		lat: param('lat'),
		lon: param('lon'),
	})),
	sunRoofControl: command('sun_roof_control', (param) => ({ state: param('sunroof_state') })),
	tonneauControl: customCommand('closure', (param) => ({ tonneau: param('tonneau_command') })),
	setScheduledCharging: command('set_scheduled_charging', (param) => {
		const [hours, minutes] = (param('schedule_time') as string).split(':').map(Number);
		return { enable: param('schedule_enable'), time: hours * 60 + minutes };
	}),
	setScheduledDeparture: command('set_scheduled_departure', (param) =>
		jsonParam(param, 'scheduled_departure_body'),
	),
	addChargeSchedule: command('add_charge_schedule', (param) => jsonParam(param, 'charge_schedule_body')),
	removeChargeSchedule: command('remove_charge_schedule', (param) => ({ id: param('schedule_id') })),
	addPreconditionSchedule: command('add_precondition_schedule', (param) =>
		jsonParam(param, 'precondition_schedule_body'),
	),
	removePreconditionSchedule: command('remove_precondition_schedule', (param) => ({ id: param('schedule_id') })),
	chargeOnSolar: customCommand('charge_on_solar', (param) => ({
		enabled: param('solar_charging_enabled'),
		lowerChargeLimit: param('solar_lower_charge_limit'),
		upperChargeLimit: param('solar_upper_charge_limit'),
	})),
	chargeStandard: command('charge_standard'),
	chargeMaxRange: command('charge_max_range'),
	scheduleSoftwareUpdate: command('schedule_software_update', (param) => ({ offset_sec: param('offset_sec') })),
	cancelSoftwareUpdate: command('cancel_software_update'),
	adjustVolume: command('adjust_volume', (param) => ({ volume: param('volume') })),
	setGuestMode: command('guest_mode', (param) => ({ enable: param('on') })),
	setVehicleName: command('set_vehicle_name', (param) => ({ vehicle_name: param('vehicle_name') })),
	setSuspensionLevel: customCommand('set_suspension_level', (param) => ({ level: param('suspension_level') })),
	setTentMode: customCommand('set_tent_mode', (param) => ({ on: param('on') })),
	dashcamSave: customCommand('dashcam_save'),
	ping: customCommand('ping'),
	cancelSohTest: customCommand('cancel_soh_test'),
	upcomingCalendarEntries: command('upcoming_calendar_entries', (param) => ({
		calendar_data: jsonParam(param, 'calendar_data'),
	})),
	navigationGpsRequest: command('navigation_gps_request', (param) => ({
		lat: param('lat'),
		lon: param('lon'),
		order: param('trip_order'),
	})),
	navigationGpsDestination: customCommand('navigation_gps_destination', (param) => ({
		lat: param('lat'),
		lon: param('lon'),
		...(param('destination_options') as IDataObject),
	})),
	navigationSuperchargerRequest: command('navigation_sc_request', (param) => ({
		id: param('supercharger_id'),
		order: param('trip_order'),
	})),
	navigationWaypointsRequest: command('navigation_waypoints_request', (param) => ({ waypoints: param('waypoints') })),
	autoSecureVehicle: customCommand('auto_secure_vehicle'),
	closure: customCommand('closure', (param) => param('closures') as IDataObject),
	setHvacRecirculation: customCommand('hvac_recirculation', (param) => ({ on: param('on') })),
	setSeatHeaters: customCommand('seat_heater', (param) => param('seat_heaters') as IDataObject),
	getChargeOnSolar: () => ({ method: 'GET', path: 'custom_command/charge_on_solar' }),
	getManagedChargingSites: () => ({ method: 'GET', path: 'custom_command/managed_charging_sites' }),
	addManagedChargingSite: customCommand('add_managed_charging_site', (param) => ({
		public_key: param('site_public_key'),
		din: param('din'),
		latitude: param('latitude'),
		longitude: param('longitude'),
	})),
	removeManagedChargingSite: customCommand('remove_managed_charging_site', (param) => ({
		public_key: param('site_public_key'),
	})),
	getNearbyChargingSites: customCommand(
		'get_nearby_charging_sites',
		(param) => param('nearby_options') as IDataObject,
	),
	// No setRateTariff: the public spec gives set_rate_tariff no fields to say
	// which tariff to set.
	getRateTariff: customCommand('get_rate_tariff'),
	startManualPreconditioning: customCommand('start_manual_preconditioning'),
	stopManualPreconditioning: customCommand('stop_manual_preconditioning'),
	setDistanceUnit: customCommand('set_distance_unit', (param) => ({ unit: param('distance_unit') })),
	setEnergyDisplayFormat: customCommand('set_energy_display_format', (param) => ({ format: param('energy_format') })),
	setTemperatureUnit: customCommand('set_temperature_unit', (param) => ({ unit: param('temperature_unit') })),
	setTimeDisplayFormat: customCommand('set_time_display_format', (param) => ({ format: param('time_format') })),
	setTirePressureUnit: customCommand('set_tire_pressure_unit', (param) => ({ unit: param('tire_pressure_unit') })),
	startLightShow: customCommand('start_light_show', (param) => ({
		show_index: param('show_index'),
		...(param('light_show_options') as IDataObject),
	})),
	stopLightShow: customCommand('stop_light_show'),
	setLightbarBrightness: customCommand('set_lightbar_brightness', (param) => ({ brightness: param('brightness') })),
	setLightbarDitch: customCommand('set_lightbar_ditch', (param) => ({ on: param('on') })),
	setLightbarMiddle: customCommand('set_lightbar_middle', (param) => ({ on: param('on') })),
	setFrontZoneLight: customCommand('front_zone_light', (param) => ({ level: param('light_level') })),
	setRearZoneLight: customCommand('rear_zone_light', (param) => ({ level: param('light_level') })),
	setTrailerLightTest: customCommand('set_trailer_light_test', (param) => ({ start: param('on') })),
	setTruckBedLightAuto: customCommand('set_truck_bed_light_auto', (param) => ({ on: param('on') })),
	setTruckBedLightBrightness: customCommand('set_truck_bed_light_brightness', (param) => ({
		brightness: param('brightness'),
	})),
	mediaNextFavorite: command('media_next_fav'),
	mediaNextTrack: command('media_next_track'),
	mediaPreviousFavorite: command('media_prev_fav'),
	mediaPreviousTrack: command('media_prev_track'),
	mediaTogglePlayback: command('media_toggle_playback'),
	mediaVolumeDown: command('media_volume_down'),
	remoteBoombox: command('remote_boombox', (param) => ({ sound: param('sound') })),
	playVideo: customCommand('play_video', (param) => ({ url: param('video_url') })),
	setKeepAccessoryPowerMode: customCommand('set_keep_accessory_power_mode', (param) => ({ on: param('on') })),
	setLowPowerMode: customCommand('set_low_power_mode', (param) => ({ on: param('on') })),
	setOutlets: customCommand('set_outlets', (param) => ({ outlet_request: param('outlet_request') })),
	setOutletSocLimit: customCommand('set_outlet_soc_limit', (param) => ({ percent: param('soc_limit_percent') })),
	setPowerFeed: customCommand('set_power_feed', (param) => ({ power_feed_request: param('power_feed_request') })),
	setPowerFeedSocLimit: customCommand('set_power_feed_soc_limit', (param) => ({
		percent: param('soc_limit_percent'),
	})),
	setPowershareDischargeLimit: customCommand('set_powershare_discharge_limit', (param) => ({
		percent: param('soc_limit_percent'),
	})),
	setPowershareFeature: customCommand('set_powershare_feature', (param) => ({ request: param('powershare_request') })),
	setPowershareRequest: customCommand('set_powershare_request', (param) => ({ request: param('powershare_request') })),
	setPinToDrive: command('set_pin_to_drive', (param) => ({ on: param('on'), password: pinText(param('pin')) })),
	resetPinToDrive: command('reset_pin_to_drive_pin'),
	clearPinToDrive: customCommand('clear_pin_to_drive', (param) => ({ pin: pinText(param('pin')) })),
	clearPinToDriveAdmin: command('clear_pin_to_drive_admin'),
	setValetMode: command('set_valet_mode', (param) => {
		const password = optionalPin(param);
		return password ? { on: param('on'), password } : { on: param('on') };
	}),
	resetValetPin: command('reset_valet_pin'),
	speedLimitActivate: command('speed_limit_activate', (param) => ({ pin: pinText(param('pin')) })),
	speedLimitDeactivate: command('speed_limit_deactivate', (param) => ({ pin: pinText(param('pin')) })),
	speedLimitClearPin: command('speed_limit_clear_pin', (param) => ({ pin: pinText(param('pin')) })),
	speedLimitClearPinAdmin: command('speed_limit_clear_pin_admin', (param) => {
		const pin = optionalPin(param);
		return pin ? { pin } : {};
	}),
	speedLimitSetLimit: command('speed_limit_set_limit', (param) => ({ limit_mph: param('limit_mph') })),
	setParentalControls: customCommand('parental_controls', (param) => ({
		activate: param('on'),
		pin: pinText(param('pin')),
	})),
	parentalControlsEnableSetting: customCommand('parental_controls_enable_setting', (param) => ({
		setting: param('parental_setting'),
		enable: param('on'),
	})),
	parentalControlsSetSpeedLimit: customCommand('parental_controls_set_speed_limit', (param) => ({
		limit_mph: param('limit_mph'),
	})),
	parentalControlsClearPin: customCommand('parental_controls_clear_pin', (param) => ({ pin: pinText(param('pin')) })),
	parentalControlsClearPinAdmin: customCommand('parental_controls_clear_pin_admin'),
};

export class TeslemetryVehicle implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Teslemetry Vehicle',
		name: 'teslemetryVehicle',
		icon: 'file:teslemetryVehicle.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Interact with Teslemetry Vehicle API',
		defaults: {
			name: 'Teslemetry Vehicle',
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
				displayName: 'VIN Name or ID',
				name: 'vin',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getVins',
				},
				default: '',
				required: true,
				description: 'Vehicle Identification Number (VIN). Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Charging', value: 'charging', description: 'Charge port, limits, amps, schedules and charging sites' },
					{ name: 'Climate', value: 'climate', description: 'Cabin climate, seats, steering wheel and preconditioning' },
					{ name: 'Display', value: 'display', description: 'Units and formats shown on the touchscreen' },
					{ name: 'Doors and Closure', value: 'closures', description: 'Locks, doors, trunks, windows, sunroof and tonneau' },
					{ name: 'Light', value: 'lights', description: 'Light show, lightbar, zone, truck bed and trailer lights' },
					{ name: 'Media', value: 'media', description: 'Playback, boombox and video. Set Volume is under Vehicle.' },
					{ name: 'Power', value: 'power', description: 'Powershare, outlets, power feeds and power modes' },
					{ name: 'Security', value: 'security', description: 'PINs, valet, guest, speed limit and parental controls' },
					{ name: 'Vehicle', value: 'vehicle', description: 'Read data, wake, navigation and other general commands' },
				],
				default: 'vehicle',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['vehicle'],
					},
				},
				options: [
					{
						name: 'Cancel Software Update',
						value: 'cancelSoftwareUpdate',
						action: 'Cancel a scheduled software update',
					},
					{
						name: 'Cancel State-of-Health Test',
						value: 'cancelSohTest',
						action: 'Cancel a running battery state of health test',
					},
					{
						name: 'Flash Lights',
						value: 'flashLights',
						action: 'Flash the lights',
					},
					{
						name: 'Get Vehicle Data',
						value: 'vehicleData',
						action: 'Get vehicle data',
					},
					{
						name: 'Honk Horn',
						value: 'honkHorn',
						action: 'Honk the horn',
					},
					{
						name: 'Navigate to Coordinates',
						value: 'navigationGpsDestination',
						action: 'Navigate to coordinates with a place name',
					},
					{
						name: 'Navigate to Coordinates (Trip Order)',
						value: 'navigationGpsRequest',
						action: 'Navigate to coordinates as a trip stop',
					},
					{
						name: 'Navigate to Supercharger',
						value: 'navigationSuperchargerRequest',
						action: 'Navigate to a supercharger',
					},
					{
						name: 'Navigate to Waypoints',
						value: 'navigationWaypointsRequest',
						action: 'Send a list of waypoints to the navigation',
					},
					{
						name: 'Navigation Request',
						value: 'navigationRequest',
						action: 'Send a navigation request to the vehicle',
					},
					{
						name: 'Ping',
						value: 'ping',
						action: 'Ping the vehicle',
						description: 'Send a command that does nothing, to check the vehicle answers',
					},
					{
						name: 'Remote Start',
						value: 'remoteStart',
						action: 'Remote start the vehicle',
					},
					{
						name: 'Save Dashcam Clip',
						value: 'dashcamSave',
						action: 'Save the last ten minutes of dashcam footage',
					},
					{
						name: 'Schedule Software Update',
						value: 'scheduleSoftwareUpdate',
						action: 'Schedule a software update install',
					},
					{
						name: 'Send Calendar Entries',
						value: 'upcomingCalendarEntries',
						action: 'Send upcoming calendar entries to the vehicle',
					},
					{
						name: 'Set Sentry Mode',
						value: 'setSentryMode',
						action: 'Enable or disable sentry mode',
					},
					{
						name: 'Set Suspension Level',
						value: 'setSuspensionLevel',
						action: 'Set the suspension level',
					},
					{
						name: 'Set Tent Mode',
						value: 'setTentMode',
						action: 'Enable or disable tent mode',
					},
					{
						name: 'Set Vehicle Name',
						value: 'setVehicleName',
						action: 'Set the vehicle name',
					},
					{
						name: 'Set Volume',
						value: 'adjustVolume',
						action: 'Set the absolute media volume',
					},
					{
						name: 'Trigger Homelink',
						value: 'triggerHomelink',
						action: 'Trigger homelink',
					},
					{
						name: 'Wake Up',
						value: 'wakeUp',
						action: 'Wake up the vehicle',
					},
				],
				default: 'vehicleData',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['closures'],
					},
				},
				options: [
					{
						name: 'Actuate Trunk',
						value: 'actuateTrunk',
						action: 'Open or close the trunk',
					},
					{
						name: 'Auto Secure Vehicle',
						value: 'autoSecureVehicle',
						action: 'Automatically secure the vehicle',
					},
					{
						name: 'Control Sunroof',
						value: 'sunRoofControl',
						action: 'Vent close or stop the sunroof',
					},
					{
						name: 'Control Tonneau',
						value: 'tonneauControl',
						action: 'Open or close the tonneau',
					},
					{
						name: 'Control Windows',
						value: 'windowControl',
						action: 'Vent or close the windows',
					},
					{
						name: 'Lock Doors',
						value: 'lockDoors',
						action: 'Lock the doors',
					},
					{
						name: 'Move Several',
						value: 'closure',
						action: 'Move several doors trunks or ports at once',
						description: 'Doors, trunks, the charge port and the tonneau',
					},
					{
						name: 'Unlock Doors',
						value: 'unlockDoors',
						action: 'Unlock the doors',
					},
				],
				default: 'lockDoors',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['climate'],
					},
				},
				options: [
					{
						name: 'Add Precondition Schedule',
						value: 'addPreconditionSchedule',
						action: 'Add or update a repeating precondition schedule',
					},
					{
						name: 'Remove Precondition Schedule',
						value: 'removePreconditionSchedule',
						action: 'Remove a precondition schedule',
					},
					{
						name: 'Set Auto Seat Climate',
						value: 'setAutoSeatClimate',
						action: 'Enable or disable automatic seat climate',
					},
					{
						name: 'Set Auto Steering Wheel Heat',
						value: 'setAutoSteeringWheelHeat',
						action: 'Enable or disable automatic steering wheel heat',
					},
					{
						name: 'Set Bioweapon Defense Mode',
						value: 'setBioweaponDefenseMode',
						action: 'Enable or disable bioweapon defense mode',
					},
					{
						name: 'Set Cabin Overheat Protection',
						value: 'setCabinOverheatProtection',
						action: 'Enable or disable cabin overheat protection',
					},
					{
						name: 'Set Cabin Overheat Protection Temperature',
						value: 'setCopTemp',
						action: 'Set the cabin overheat protection temperature limit',
					},
					{
						name: 'Set Climate Keeper Mode',
						value: 'setClimateKeeperMode',
						action: 'Set climate keeper mode',
					},
					{
						name: 'Set HVAC Recirculation',
						value: 'setHvacRecirculation',
						action: 'Enable or disable cabin air recirculation',
					},
					{
						name: 'Set Multiple Seat Heaters',
						value: 'setSeatHeaters',
						action: 'Set several seat heaters at once',
					},
					{
						name: 'Set Preconditioning Max',
						value: 'setPreconditioningMax',
						action: 'Enable or disable maximum power preconditioning',
					},
					{
						name: 'Set Seat Cooler',
						value: 'setSeatCooler',
						action: 'Set front seat cooler level',
					},
					{
						name: 'Set Seat Heater',
						value: 'setSeatHeater',
						action: 'Set seat heater level',
					},
					{
						name: 'Set Steering Wheel Heat Level',
						value: 'setSteeringWheelHeatLevel',
						action: 'Set steering wheel heat level',
					},
					{
						name: 'Set Steering Wheel Heater',
						value: 'setSteeringWheelHeater',
						action: 'Set steering wheel heater',
					},
					{
						name: 'Set Temperatures',
						value: 'setTemps',
						action: 'Set driver and passenger temperatures',
					},
					{
						name: 'Start HVAC',
						value: 'startAutoConditioning',
						action: 'Start auto conditioning',
					},
					{
						name: 'Stop HVAC',
						value: 'stopAutoConditioning',
						action: 'Stop auto conditioning',
					},
				],
				default: 'startAutoConditioning',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['charging'],
					},
				},
				options: [
					{
						name: 'Add Charge Schedule',
						value: 'addChargeSchedule',
						action: 'Add or update a repeating charge schedule',
					},
					{
						name: 'Add Managed Charging Site',
						value: 'addManagedChargingSite',
						action: 'Add a managed charging site',
						description: 'Let the vehicle charge on solar at a Powerwall site',
					},
					{
						name: 'Charge on Solar',
						value: 'chargeOnSolar',
						action: 'Enable or disable charging on solar with limits',
					},
					{
						name: 'Charge to Max Range',
						value: 'chargeMaxRange',
						action: 'Set the charge limit to max range',
					},
					{
						name: 'Charge to Standard',
						value: 'chargeStandard',
						action: 'Set the charge limit to standard',
					},
					{
						name: 'Close Charge Port',
						value: 'closeChargePort',
						action: 'Close charge port',
					},
					{
						name: 'Get Charge on Solar',
						value: 'getChargeOnSolar',
						action: 'Get the charge on solar settings',
					},
					{
						name: 'Get Managed Charging Sites',
						value: 'getManagedChargingSites',
						action: 'Get the managed charging sites',
						description: 'List the Powerwall sites the vehicle will charge on solar at',
					},
					{
						name: 'Get Nearby Charging Sites',
						value: 'getNearbyChargingSites',
						action: 'Get nearby charging sites',
					},
					{
						name: 'Get Rate Tariff',
						value: 'getRateTariff',
						action: 'Get the rate tariff stored on the vehicle',
					},
					{
						name: 'Open Charge Port',
						value: 'openChargePort',
						action: 'Open charge port',
					},
					{
						name: 'Remove Charge Schedule',
						value: 'removeChargeSchedule',
						action: 'Remove a charge schedule',
					},
					{
						name: 'Remove Managed Charging Site',
						value: 'removeManagedChargingSite',
						action: 'Remove a managed charging site',
					},
					{
						name: 'Set Charge Limit',
						value: 'setChargeLimit',
						action: 'Set charge limit percentage',
					},
					{
						name: 'Set Charging Amps',
						value: 'setChargingAmps',
						action: 'Set charging amps',
					},
					{
						name: 'Set Scheduled Charging',
						value: 'setScheduledCharging',
						action: 'Enable or disable scheduled charging',
					},
					{
						name: 'Set Scheduled Departure',
						value: 'setScheduledDeparture',
						action: 'Set scheduled departure and off peak charging',
					},
					{
						name: 'Start Battery Preconditioning',
						value: 'startManualPreconditioning',
						action: 'Start warming the battery for fast charging',
						description: 'Needs vehicle firmware 2026.44 or later',
					},
					{
						name: 'Start Charging',
						value: 'startCharging',
						action: 'Start charging',
					},
					{
						name: 'Stop Battery Preconditioning',
						value: 'stopManualPreconditioning',
						action: 'Stop warming the battery for fast charging',
						description: 'Needs vehicle firmware 2026.44 or later',
					},
					{
						name: 'Stop Charging',
						value: 'stopCharging',
						action: 'Stop charging',
					},
				],
				default: 'startCharging',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: { resource: ['display'] },
				},
				options: [
					{
						name: 'Set Distance Unit',
						value: 'setDistanceUnit',
						action: 'Set the displayed distance unit',
					},
					{
						name: 'Set Energy Display Format',
						value: 'setEnergyDisplayFormat',
						action: 'Set the displayed energy format',
					},
					{
						name: 'Set Temperature Unit',
						value: 'setTemperatureUnit',
						action: 'Set the displayed temperature unit',
					},
					{
						name: 'Set Time Format',
						value: 'setTimeDisplayFormat',
						action: 'Set the displayed time format',
					},
					{
						name: 'Set Tire Pressure Unit',
						value: 'setTirePressureUnit',
						action: 'Set the displayed tire pressure unit',
					},
				],
				default: 'setDistanceUnit',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: { resource: ['lights'] },
				},
				options: [
					{
						name: 'Set Front Zone Light',
						value: 'setFrontZoneLight',
						action: 'Set the front zone light level',
					},
					{
						name: 'Set Lightbar Brightness',
						value: 'setLightbarBrightness',
						action: 'Set the lightbar brightness',
					},
					{
						name: 'Set Lightbar Ditch Lights',
						value: 'setLightbarDitch',
						action: 'Turn the lightbar ditch lights on or off',
					},
					{
						name: 'Set Lightbar Middle',
						value: 'setLightbarMiddle',
						action: 'Turn the middle of the lightbar on or off',
					},
					{
						name: 'Set Rear Zone Light',
						value: 'setRearZoneLight',
						action: 'Set the rear zone light level',
					},
					{
						name: 'Set Trailer Light Test',
						value: 'setTrailerLightTest',
						action: 'Start or stop the trailer light test',
					},
					{
						name: 'Set Truck Bed Light Auto',
						value: 'setTruckBedLightAuto',
						action: 'Enable or disable the automatic truck bed light',
					},
					{
						name: 'Set Truck Bed Light Brightness',
						value: 'setTruckBedLightBrightness',
						action: 'Set the truck bed light brightness',
					},
					{
						name: 'Start Light Show',
						value: 'startLightShow',
						action: 'Start a light show',
					},
					{
						name: 'Stop Light Show',
						value: 'stopLightShow',
						action: 'Stop the light show',
					},
				],
				default: 'startLightShow',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: { resource: ['media'] },
				},
				options: [
					{
						name: 'Next Favorite',
						value: 'mediaNextFavorite',
						action: 'Play the next favorite',
					},
					{
						name: 'Next Track',
						value: 'mediaNextTrack',
						action: 'Play the next track',
					},
					{
						name: 'Play Boombox Sound',
						value: 'remoteBoombox',
						action: 'Play a sound on the external speaker',
					},
					{
						name: 'Play Video',
						value: 'playVideo',
						action: 'Play a video in the vehicle',
					},
					{
						name: 'Previous Favorite',
						value: 'mediaPreviousFavorite',
						action: 'Play the previous favorite',
					},
					{
						name: 'Previous Track',
						value: 'mediaPreviousTrack',
						action: 'Play the previous track',
					},
					{
						name: 'Toggle Playback',
						value: 'mediaTogglePlayback',
						action: 'Toggle between play and pause',
					},
					{
						name: 'Volume Down',
						value: 'mediaVolumeDown',
						action: 'Turn the volume down by one step',
					},
				],
				default: 'mediaTogglePlayback',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: { resource: ['power'] },
				},
				options: [
					{
						name: 'Set Keep Accessory Power',
						value: 'setKeepAccessoryPowerMode',
						action: 'Enable or disable keep accessory power',
					},
					{
						name: 'Set Low Power Mode',
						value: 'setLowPowerMode',
						action: 'Enable or disable low power mode',
					},
					{
						name: 'Set Outlet Charge Limit',
						value: 'setOutletSocLimit',
						action: 'Set the battery limit for the outlets',
						description: 'Cybertruck only',
					},
					{
						name: 'Set Outlets',
						value: 'setOutlets',
						action: 'Turn the outlets on or off',
						description: 'Cybertruck only',
					},
					{
						name: 'Set Power Feed',
						value: 'setPowerFeed',
						action: 'Turn the power feeds on or off',
						description: 'Cybertruck only',
					},
					{
						name: 'Set Power Feed Charge Limit',
						value: 'setPowerFeedSocLimit',
						action: 'Set the battery limit for the power feeds',
						description: 'Cybertruck only',
					},
					{
						name: 'Set Powershare Discharge Limit',
						value: 'setPowershareDischargeLimit',
						action: 'Set the powershare discharge limit',
					},
					{
						name: 'Set Powershare Feature',
						value: 'setPowershareFeature',
						action: 'Enable or disable the powershare feature',
					},
					{
						name: 'Set Powershare Request',
						value: 'setPowershareRequest',
						action: 'Request powershare on or off',
					},
				],
				default: 'setPowershareRequest',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: { resource: ['security'] },
				},
				options: [
					{
						name: 'Activate Speed Limit',
						value: 'speedLimitActivate',
						action: 'Activate speed limit mode',
					},
					{
						name: 'Clear Parental Controls PIN',
						value: 'parentalControlsClearPin',
						action: 'Clear the parental controls PIN',
					},
					{
						name: 'Clear Parental Controls PIN (Admin)',
						value: 'parentalControlsClearPinAdmin',
						action: 'Clear the parental controls PIN as an admin',
					},
					{
						name: 'Clear PIN to Drive',
						value: 'clearPinToDrive',
						action: 'Turn off PIN to drive with its PIN',
					},
					{
						name: 'Clear PIN to Drive (Admin)',
						value: 'clearPinToDriveAdmin',
						action: 'Turn off PIN to drive as an admin',
						description: 'Also resets the PIN. For owners and fleet managers. Needs vehicle firmware 2023.44 or later.',
					},
					{
						name: 'Clear Speed Limit PIN',
						value: 'speedLimitClearPin',
						action: 'Turn off speed limit mode and clear its PIN',
					},
					{
						name: 'Clear Speed Limit PIN (Admin)',
						value: 'speedLimitClearPinAdmin',
						action: 'Clear the speed limit PIN as an admin',
						description: 'Also turns off speed limit mode. For owners and fleet managers. Needs vehicle firmware 2023.38 or later.',
					},
					{
						name: 'Deactivate Speed Limit',
						value: 'speedLimitDeactivate',
						action: 'Deactivate speed limit mode',
					},
					{
						name: 'Reset PIN to Drive',
						value: 'resetPinToDrive',
						action: 'Remove the PIN to drive PIN',
						description: 'PIN to Drive must be off',
					},
					{
						name: 'Reset Valet PIN',
						value: 'resetValetPin',
						action: 'Remove the valet mode PIN',
						description: 'Valet Mode must be off',
					},
					{
						name: 'Set Guest Mode',
						value: 'setGuestMode',
						action: 'Enable or disable guest mode',
						description: 'Needs vehicle firmware 2024.14 or later',
					},
					{
						name: 'Set Parental Controls',
						value: 'setParentalControls',
						action: 'Activate or deactivate parental controls',
					},
					{
						name: 'Set Parental Controls Setting',
						value: 'parentalControlsEnableSetting',
						action: 'Enable or disable one parental control',
					},
					{
						name: 'Set Parental Controls Speed Limit',
						value: 'parentalControlsSetSpeedLimit',
						action: 'Set the parental controls speed limit',
					},
					{
						name: 'Set PIN to Drive',
						value: 'setPinToDrive',
						action: 'Set PIN to drive',
						description: 'For owners and fleet managers. The vehicle keeps an existing PIN and ignores a new one until Reset PIN to Drive runs.',
					},
					{
						name: 'Set Speed Limit',
						value: 'speedLimitSetLimit',
						action: 'Set the maximum speed for speed limit mode',
					},
					{
						name: 'Set Valet Mode',
						value: 'setValetMode',
						action: 'Enable or disable valet mode',
					},
				],
				default: 'setValetMode',
			},
			// Operation parameters
			{
				displayName: 'Which Trunk',
				name: 'which_trunk',
				type: 'options',
				options: [
					{ name: 'Rear', value: 'rear' },
					{ name: 'Front', value: 'front' },
				],
				default: 'rear',
				displayOptions: {
					show: {
						operation: ['actuateTrunk'],
					},
				},
			},
			{
				displayName: 'Driver Temp (C)',
				name: 'driver_temp',
				type: 'number',
				default: 20,
				displayOptions: {
					show: {
						operation: ['setTemps'],
					},
				},
			},
			{
				displayName: 'Passenger Temp (C)',
				name: 'passenger_temp',
				type: 'number',
				default: 20,
				displayOptions: {
					show: {
						operation: ['setTemps'],
					},
				},
			},
			{
				displayName: 'Seat Position',
				name: 'heater',
				type: 'options',
				options: [
					{ name: 'Front Left', value: 'front_left' },
					{ name: 'Front Right', value: 'front_right' },
					{ name: 'Rear Center', value: 'rear_center' },
					{ name: 'Rear Left', value: 'rear_left' },
					{ name: 'Rear Right', value: 'rear_right' },
				],
				default: 'front_left',
				displayOptions: {
					show: {
						operation: ['setSeatHeater'],
					},
				},
			},
			{
				displayName: 'Level (0-3)',
				name: 'level',
				type: 'number',
				typeOptions: {
					maxValue: 3,
					minValue: 0,
				},
				default: 3,
				displayOptions: {
					show: {
						operation: ['setSeatHeater'],
					},
				},
			},
			{
				displayName: 'On',
				name: 'on',
				type: 'boolean',
				default: true,
				displayOptions: {
					show: {
						operation: [
							'setSteeringWheelHeater',
							'setSentryMode',
							'setGuestMode',
							'setHvacRecirculation',
							'setKeepAccessoryPowerMode',
							'setLightbarDitch',
							'setLightbarMiddle',
							'setLowPowerMode',
							'setParentalControls',
							'parentalControlsEnableSetting',
							'setPinToDrive',
							'setTentMode',
							'setTrailerLightTest',
							'setTruckBedLightAuto',
							'setValetMode',
						],
					},
				},
			},
			{
				displayName: 'Charge Limit (%)',
				name: 'percent',
				type: 'number',
				typeOptions: {
					maxValue: 100,
					minValue: 0,
				},
				default: 80,
				displayOptions: {
					show: {
						operation: ['setChargeLimit'],
					},
				},
			},
			{
				displayName: 'Charging Amps',
				name: 'charging_amps',
				type: 'number',
				default: 10,
				displayOptions: {
					show: {
						operation: ['setChargingAmps'],
					},
				},
			},
			{
				displayName: 'Latitude',
				name: 'lat',
				type: 'number',
				default: 0,
				displayOptions: {
					show: {
						operation: ['triggerHomelink', 'windowControl', 'navigationGpsRequest', 'navigationGpsDestination'],
					},
				},
			},
			{
				displayName: 'Longitude',
				name: 'lon',
				type: 'number',
				default: 0,
				displayOptions: {
					show: {
						operation: ['triggerHomelink', 'windowControl', 'navigationGpsRequest', 'navigationGpsDestination'],
					},
				},
			},
			{
				displayName: 'Destination',
				name: 'value',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						operation: ['navigationRequest'],
					},
				},
				description: 'The destination address or coordinates to navigate to',
			},
			{
				displayName: 'Front Seat Position',
				name: 'front_seat_position',
				type: 'options',
				options: [
					{ name: 'Front Left', value: 'front_left' },
					{ name: 'Front Right', value: 'front_right' },
				],
				default: 'front_left',
				displayOptions: {
					show: {
						operation: ['setSeatCooler', 'setAutoSeatClimate'],
					},
				},
			},
			{
				displayName: 'Cooler Level (0-3)',
				name: 'seat_cooler_level',
				type: 'number',
				typeOptions: { maxValue: 3, minValue: 0 },
				default: 3,
				displayOptions: {
					show: {
						operation: ['setSeatCooler'],
					},
				},
			},
			{
				displayName: 'Steering Wheel Heat Level',
				name: 'steering_wheel_heat_level',
				type: 'options',
				options: [
					{ name: 'Off', value: 0 },
					{ name: 'Low', value: 1 },
					{ name: 'High', value: 3 },
				],
				default: 1,
				displayOptions: {
					show: {
						operation: ['setSteeringWheelHeatLevel'],
					},
				},
			},
			{
				displayName: 'On',
				name: 'auto_climate_on',
				type: 'boolean',
				default: true,
				displayOptions: {
					show: {
						operation: [
							'setAutoSeatClimate',
							'setAutoSteeringWheelHeat',
							'setCabinOverheatProtection',
							'setBioweaponDefenseMode',
							'setPreconditioningMax',
						],
					},
				},
			},
			{
				displayName: 'Fan Only',
				name: 'fan_only',
				type: 'boolean',
				default: false,
				description: 'Whether cabin overheat protection should run the fan only, without air conditioning',
				displayOptions: {
					show: {
						operation: ['setCabinOverheatProtection'],
					},
				},
			},
			{
				displayName: 'Cabin Overheat Protection Temperature',
				name: 'cop_temp',
				type: 'options',
				options: [
					{ name: 'Low', value: 0 },
					{ name: 'Medium', value: 1 },
					{ name: 'High', value: 2 },
				],
				default: 1,
				displayOptions: {
					show: {
						operation: ['setCopTemp'],
					},
				},
			},
			{
				displayName: 'Climate Keeper Mode',
				name: 'climate_keeper_mode',
				type: 'options',
				options: [
					{ name: 'Off', value: 0 },
					{ name: 'On', value: 1 },
					{ name: 'Dog Mode', value: 2 },
					{ name: 'Camp Mode', value: 3 },
				],
				default: 0,
				displayOptions: {
					show: {
						operation: ['setClimateKeeperMode'],
					},
				},
			},
			{
				displayName: 'Manual Override',
				name: 'manual_override',
				type: 'boolean',
				default: false,
				description: 'Whether this was manually triggered by a person rather than automation',
				displayOptions: {
					show: {
						operation: ['setBioweaponDefenseMode', 'setPreconditioningMax'],
					},
				},
			},
			{
				displayName: 'Window Command',
				name: 'window_command',
				type: 'options',
				options: [
					{ name: 'Vent', value: 'vent' },
					{ name: 'Close', value: 'close' },
				],
				default: 'vent',
				displayOptions: {
					show: {
						operation: ['windowControl'],
					},
				},
			},
			{
				displayName: 'Sunroof State',
				name: 'sunroof_state',
				type: 'options',
				options: [
					{ name: 'Vent', value: 'vent' },
					{ name: 'Close', value: 'close' },
					{ name: 'Stop', value: 'stop' },
				],
				default: 'vent',
				displayOptions: {
					show: {
						operation: ['sunRoofControl'],
					},
				},
			},
			{
				displayName: 'Tonneau Command',
				name: 'tonneau_command',
				type: 'options',
				options: [
					{ name: 'Open', value: 'open' },
					{ name: 'Close', value: 'close' },
				],
				default: 'open',
				description: 'Cybertruck tonneau only supports fully open/close, not intermediate positions',
				displayOptions: {
					show: {
						operation: ['tonneauControl'],
					},
				},
			},
			{
				displayName: 'Enable',
				name: 'schedule_enable',
				type: 'boolean',
				default: true,
				displayOptions: {
					show: {
						operation: ['setScheduledCharging'],
					},
				},
			},
			{
				displayName: 'Charging Time',
				name: 'schedule_time',
				type: 'string',
				default: '00:00',
				placeholder: 'HH:mm',
				description: 'Time of day charging should start (24-hour HH:mm), in the vehicle\'s local time',
				displayOptions: {
					show: {
						operation: ['setScheduledCharging'],
					},
				},
			},
			{
				displayName: 'Schedule ID',
				name: 'schedule_id',
				type: 'number',
				default: 0,
				description: 'The ID of an existing schedule to remove',
				displayOptions: {
					show: {
						operation: ['removeChargeSchedule', 'removePreconditionSchedule'],
					},
				},
			},
			{
				displayName: 'Scheduled Departure (JSON)',
				name: 'scheduled_departure_body',
				type: 'json',
				default:
					'{\n  "enable": true,\n  "departure_time": 480,\n  "preconditioning_enabled": true,\n  "off_peak_charging_enabled": true\n}',
				description: 'Body for setScheduledDeparture. departure_time/end_off_peak_time are minutes into the day (1:05 AM = 65).',
				displayOptions: {
					show: {
						operation: ['setScheduledDeparture'],
					},
				},
			},
			{
				displayName: 'Charge Schedule (JSON)',
				name: 'charge_schedule_body',
				type: 'json',
				default:
					'{\n  "days_of_week": "All",\n  "enabled": true,\n  "start_enabled": true,\n  "start_time": 60,\n  "end_enabled": false,\n  "lat": 0,\n  "lon": 0\n}',
				description: 'Body for addChargeSchedule. start_time/end_time are minutes into the day (1:05 AM = 65).',
				displayOptions: {
					show: {
						operation: ['addChargeSchedule'],
					},
				},
			},
			{
				displayName: 'Precondition Schedule (JSON)',
				name: 'precondition_schedule_body',
				type: 'json',
				default:
					'{\n  "days_of_week": "All",\n  "enabled": true,\n  "precondition_time": 420,\n  "lat": 0,\n  "lon": 0\n}',
				description: 'Body for addPreconditionSchedule. precondition_time is minutes into the day (1:05 AM = 65).',
				displayOptions: {
					show: {
						operation: ['addPreconditionSchedule'],
					},
				},
			},
			{
				displayName: 'Enabled',
				name: 'solar_charging_enabled',
				type: 'boolean',
				default: true,
				displayOptions: {
					show: {
						operation: ['chargeOnSolar'],
					},
				},
			},
			{
				displayName: 'Lower Charge Limit (%)',
				name: 'solar_lower_charge_limit',
				type: 'number',
				typeOptions: { maxValue: 100, minValue: 0 },
				default: 50,
				displayOptions: {
					show: {
						operation: ['chargeOnSolar'],
					},
				},
			},
			{
				displayName: 'Upper Charge Limit (%)',
				name: 'solar_upper_charge_limit',
				type: 'number',
				typeOptions: { maxValue: 100, minValue: 0 },
				default: 90,
				displayOptions: {
					show: {
						operation: ['chargeOnSolar'],
					},
				},
			},
			{
				displayName: 'Offset (Seconds)',
				name: 'offset_sec',
				type: 'number',
				default: 0,
				description: 'Delay from now before the software update install begins',
				displayOptions: {
					show: {
						operation: ['scheduleSoftwareUpdate'],
					},
				},
			},
			{
				displayName: 'Volume',
				name: 'volume',
				type: 'number',
				typeOptions: { numberPrecision: 2 },
				default: 5,
				description: 'Absolute volume on the vehicle\'s own scale (read MediaAudioVolumeMax via a Signal trigger for the ceiling)',
				displayOptions: {
					show: {
						operation: ['adjustVolume'],
					},
				},
			},
			{
				displayName: 'Closures',
				name: 'closures',
				type: 'collection',
				options: [
					{
						displayName: 'Charge Port',
						name: 'chargePort',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
					{
						displayName: 'Front Driver Door',
						name: 'frontDriverDoor',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
					{
						displayName: 'Front Passenger Door',
						name: 'frontPassengerDoor',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
					{
						displayName: 'Front Trunk',
						name: 'frontTrunk',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
					{
						displayName: 'Rear Driver Door',
						name: 'rearDriverDoor',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
					{
						displayName: 'Rear Passenger Door',
						name: 'rearPassengerDoor',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
					{
						displayName: 'Rear Trunk',
						name: 'rearTrunk',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
					{
						displayName: 'Tonneau',
						name: 'tonneau',
						type: 'options',
						options: [
							{ name: 'Close', value: 'close' },
							{ name: 'Move', value: 'move' },
							{ name: 'None', value: 'none' },
							{ name: 'Open', value: 'open' },
							{ name: 'Stop', value: 'stop' },
						],
						default: 'open',
					},
				],
				default: {  },
				placeholder: 'Add Closure',
				description: 'Closures you do not add stay as they are',
				displayOptions: {
					show: { operation: ['closure'] },
				},
			},
			{
				displayName: 'Seat Heaters',
				name: 'seat_heaters',
				type: 'collection',
				options: [
					{
						displayName: 'Front Left',
						name: 'frontLeft',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Front Right',
						name: 'frontRight',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Rear Center',
						name: 'rearCenter',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Rear Left',
						name: 'rearLeft',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Rear Left Back',
						name: 'rearLeftBack',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Rear Right',
						name: 'rearRight',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Rear Right Back',
						name: 'rearRightBack',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Third Row Left',
						name: 'thirdRowLeft',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
					{
						displayName: 'Third Row Right',
						name: 'thirdRowRight',
						type: 'options',
						options: [
							{ name: 'Off', value: 'off' },
							{ name: 'Low', value: 'low' },
							{ name: 'Medium', value: 'medium' },
							{ name: 'High', value: 'high' },
						],
						default: 'high',
					},
				],
				default: {  },
				placeholder: 'Add Seat',
				description: 'Seats you do not add stay as they are',
				displayOptions: {
					show: { operation: ['setSeatHeaters'] },
				},
			},
			{
				displayName: 'Trip Order',
				name: 'trip_order',
				type: 'options',
				options: [
					{ name: 'Replace Trip', value: 1 },
					{ name: 'Add as Next Stop', value: 2 },
					{ name: 'Add as Last Stop', value: 3 },
				],
				default: 1,
				required: true,
				displayOptions: {
					show: { operation: ['navigationGpsRequest', 'navigationSuperchargerRequest'] },
				},
			},
			{
				displayName: 'Supercharger ID',
				name: 'supercharger_id',
				type: 'number',
				typeOptions: { numberPrecision: 0 },
				default: 0,
				required: true,
				description: "Tesla's number for the Supercharger location",
				displayOptions: {
					show: { operation: ['navigationSuperchargerRequest'] },
				},
			},
			{
				displayName: 'Waypoints',
				name: 'waypoints',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'refId:ChIJIQBpAG2ahYAR_6128GcTUEo,refId:ChIJw____96GhYARCVVwg5cT7c0',
				description: 'Comma-separated Google Maps place IDs, each starting with refId:',
				displayOptions: {
					show: { operation: ['navigationWaypointsRequest'] },
				},
			},
			{
				displayName: 'Options',
				name: 'destination_options',
				type: 'collection',
				options: [
					{
						displayName: 'Destination Name',
						name: 'destination',
						type: 'string',
						default: '',
					},
					{
						displayName: 'Trip Order',
						name: 'order',
						type: 'options',
						options: [
							{ name: 'Add as Last Stop', value: 'append' },
							{ name: 'Add as Next Stop', value: 'prepend' },
							{ name: 'Replace Trip', value: 'replace' },
						],
						default: 'replace',
					},
				],
				default: {  },
				placeholder: 'Add option',
				displayOptions: {
					show: { operation: ['navigationGpsDestination'] },
				},
			},
			{
				displayName: 'Calendar Data (JSON)',
				name: 'calendar_data',
				type: 'json',
				default: '',
				required: true,
				description: 'The calendar entries to send, as a JSON object',
				displayOptions: {
					show: { operation: ['upcomingCalendarEntries'] },
				},
			},
			{
				displayName: 'Suspension Level',
				name: 'suspension_level',
				type: 'options',
				options: [
					{ name: 'Entry', value: 'entry' },
					{ name: 'Extract', value: 'extract' },
					{ name: 'High', value: 'high' },
					{ name: 'Low', value: 'low' },
					{ name: 'Medium', value: 'medium' },
					{ name: 'Very High', value: 'very_high' },
				],
				default: 'medium',
				required: true,
				displayOptions: {
					show: { operation: ['setSuspensionLevel'] },
				},
			},
			{
				displayName: 'Vehicle Name',
				name: 'vehicle_name',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: { operation: ['setVehicleName'] },
				},
			},
			{
				displayName: 'Site Public Key',
				name: 'site_public_key',
				type: 'string',
				default: '',
				required: true,
				description: "The gateway's signing key. For Add, use the key from Get Signed Commands Public Key in the Energy node. For Remove, use the key from Get Managed Charging Sites.",
				displayOptions: {
					show: { operation: ['addManagedChargingSite', 'removeManagedChargingSite'] },
				},
			},
			{
				displayName: 'Gateway DIN',
				name: 'din',
				type: 'string',
				default: '',
				required: true,
				description: "The Powerwall gateway's device number, from Get System Info in the Energy node",
				displayOptions: {
					show: { operation: ['addManagedChargingSite'] },
				},
			},
			{
				displayName: 'Site Latitude',
				name: 'latitude',
				type: 'number',
				typeOptions: { maxValue: 90, minValue: -90 },
				default: 0,
				required: true,
				displayOptions: {
					show: { operation: ['addManagedChargingSite'] },
				},
			},
			{
				displayName: 'Site Longitude',
				name: 'longitude',
				type: 'number',
				typeOptions: { maxValue: 180, minValue: -180 },
				default: 0,
				required: true,
				displayOptions: {
					show: { operation: ['addManagedChargingSite'] },
				},
			},
			{
				displayName: 'Options',
				name: 'nearby_options',
				type: 'collection',
				options: [
					{
						displayName: 'Count',
						name: 'count',
						type: 'number',
						typeOptions: { numberPrecision: 0 },
						default: 10,
						description: 'How many sites to return',
					},
					{
						displayName: 'Include Metadata',
						name: 'include_metadata',
						type: 'boolean',
						default: true,
					},
					{
						displayName: 'Radius',
						name: 'radius',
						type: 'number',
						typeOptions: { numberPrecision: 0 },
						default: 50,
						description: 'How far from the vehicle to search',
					},
				],
				default: {  },
				placeholder: 'Add option',
				displayOptions: {
					show: { operation: ['getNearbyChargingSites'] },
				},
			},
			{
				displayName: 'Distance Unit',
				name: 'distance_unit',
				type: 'options',
				options: [
					{ name: 'Kilometers', value: 'kilometers' },
					{ name: 'Miles', value: 'miles' },
				],
				default: 'kilometers',
				required: true,
				displayOptions: {
					show: { operation: ['setDistanceUnit'] },
				},
			},
			{
				displayName: 'Energy Format',
				name: 'energy_format',
				type: 'options',
				options: [
					{ name: 'Distance', value: 'distance' },
					{ name: 'Percentage', value: 'percentage' },
				],
				default: 'percentage',
				required: true,
				displayOptions: {
					show: { operation: ['setEnergyDisplayFormat'] },
				},
			},
			{
				displayName: 'Temperature Unit',
				name: 'temperature_unit',
				type: 'options',
				options: [
					{ name: 'Celsius', value: 'celsius' },
					{ name: 'Fahrenheit', value: 'fahrenheit' },
				],
				default: 'celsius',
				required: true,
				displayOptions: {
					show: { operation: ['setTemperatureUnit'] },
				},
			},
			{
				displayName: 'Time Format',
				name: 'time_format',
				type: 'options',
				options: [
					{ name: '12-Hour', value: '12' },
					{ name: '24-Hour', value: '24' },
				],
				default: '24',
				required: true,
				displayOptions: {
					show: { operation: ['setTimeDisplayFormat'] },
				},
			},
			{
				displayName: 'Tire Pressure Unit',
				name: 'tire_pressure_unit',
				type: 'options',
				options: [
					{ name: 'Bar', value: 'bar' },
					{ name: 'PSI', value: 'psi' },
				],
				default: 'psi',
				required: true,
				displayOptions: {
					show: { operation: ['setTirePressureUnit'] },
				},
			},
			{
				displayName: 'Light Level',
				name: 'light_level',
				type: 'options',
				options: [
					{ name: 'Off', value: 'off' },
					{ name: 'Low', value: 'low' },
					{ name: 'Medium', value: 'med' },
					{ name: 'High', value: 'high' },
				],
				default: 'high',
				required: true,
				displayOptions: {
					show: { operation: ['setFrontZoneLight', 'setRearZoneLight'] },
				},
			},
			{
				displayName: 'Brightness',
				name: 'brightness',
				type: 'number',
				typeOptions: { minValue: 0, numberPrecision: 0 },
				default: 0,
				required: true,
				description: 'Whole number, 0 or more',
				displayOptions: {
					show: { operation: ['setLightbarBrightness', 'setTruckBedLightBrightness'] },
				},
			},
			{
				displayName: 'Light Show Index',
				name: 'show_index',
				type: 'number',
				typeOptions: { numberPrecision: 0 },
				default: 0,
				required: true,
				description: 'Which light show to play, by its number',
				displayOptions: {
					show: { operation: ['startLightShow'] },
				},
			},
			{
				displayName: 'Options',
				name: 'light_show_options',
				type: 'collection',
				options: [
					{
						displayName: 'Dance Moves',
						name: 'dance_moves',
						type: 'boolean',
						default: true,
						description: 'Whether to enable dance moves during the show',
					},
					{
						displayName: 'Start Time (Ms)',
						name: 'start_time',
						type: 'number',
						typeOptions: { numberPrecision: 0 },
						default: 0,
						description: 'When to start, in milliseconds since 1 January 1970 UTC',
					},
					{
						displayName: 'Volume',
						name: 'volume',
						type: 'number',
						default: 5,
					},
				],
				default: {  },
				placeholder: 'Add option',
				displayOptions: {
					show: { operation: ['startLightShow'] },
				},
			},
			{
				displayName: 'Sound',
				name: 'sound',
				type: 'number',
				default: 0,
				required: true,
				description: 'The number of the sound to play',
				displayOptions: {
					show: { operation: ['remoteBoombox'] },
				},
			},
			{
				displayName: 'Video URL',
				name: 'video_url',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'https://www.youtube.com/watch?v=BO1XXRwp3mc',
				displayOptions: {
					show: { operation: ['playVideo'] },
				},
			},
			{
				displayName: 'Battery Limit (%)',
				name: 'soc_limit_percent',
				type: 'number',
				typeOptions: { maxValue: 100, minValue: 0, numberPrecision: 0 },
				default: 20,
				required: true,
				displayOptions: {
					show: {
						operation: ['setOutletSocLimit', 'setPowerFeedSocLimit', 'setPowershareDischargeLimit'],
					},
				},
			},
			{
				displayName: 'Outlets',
				name: 'outlet_request',
				type: 'options',
				options: [
					{ name: 'Cabin', value: 'cabin' },
					{ name: 'Cabin and Bed', value: 'cabin_and_bed' },
					{ name: 'Off', value: 'off' },
				],
				default: 'cabin_and_bed',
				required: true,
				displayOptions: {
					show: { operation: ['setOutlets'] },
				},
			},
			{
				displayName: 'Power Feed',
				name: 'power_feed_request',
				type: 'options',
				options: [
					{ name: 'Feed 1', value: 'feed_1' },
					{ name: 'Feed 1 and Feed 2', value: 'feed_1_and_feed_2' },
					{ name: 'Feed 2', value: 'feed_2' },
					{ name: 'Off', value: 'off' },
				],
				default: 'feed_1_and_feed_2',
				required: true,
				displayOptions: {
					show: { operation: ['setPowerFeed'] },
				},
			},
			{
				displayName: 'Powershare',
				name: 'powershare_request',
				type: 'options',
				options: [
					{ name: 'Off', value: 'off' },
					{ name: 'On', value: 'on' },
				],
				default: 'on',
				required: true,
				displayOptions: {
					show: { operation: ['setPowershareFeature', 'setPowershareRequest'] },
				},
			},
			{
				displayName: 'Parental Control',
				name: 'parental_setting',
				type: 'options',
				options: [
					{ name: 'Acceleration', value: 'acceleration' },
					{ name: 'Curfew', value: 'curfew' },
					{ name: 'Safety Features', value: 'safety_features' },
					{ name: 'Speed Limit', value: 'speed_limit' },
				],
				default: 'speed_limit',
				required: true,
				displayOptions: {
					show: { operation: ['parentalControlsEnableSetting'] },
				},
			},
			{
				displayName: 'PIN',
				name: 'pin',
				type: 'string',
				typeOptions: { password: true },
				default: '',
				required: true,
				description: 'Four digits',
				displayOptions: {
					show: {
						operation: [
							'clearPinToDrive',
							'setParentalControls',
							'parentalControlsClearPin',
							'setPinToDrive',
							'speedLimitActivate',
							'speedLimitClearPin',
							'speedLimitDeactivate',
						],
					},
				},
			},
			{
				displayName: 'Options',
				name: 'pin_options',
				type: 'collection',
				default: {},
				placeholder: 'Add option',
				options: [
					{
						displayName: 'PIN',
						name: 'pin',
						type: 'string',
						typeOptions: { password: true },
						default: '',
						description: 'Four digits',
					},
				],
				displayOptions: {
					show: {
						operation: ['setValetMode', 'speedLimitClearPinAdmin'],
					},
				},
			},
			{
				displayName: 'Speed Limit (Mph)',
				name: 'limit_mph',
				type: 'number',
				default: 65,
				required: true,
				displayOptions: {
					show: { operation: ['speedLimitSetLimit', 'parentalControlsSetSpeedLimit'] },
				},
			},
		],
	};

	methods = {
		loadOptions: {
			async getVins(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return loadOptions(this, () => vehicleOptions(this));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			try {
				const operation = this.getNodeParameter('operation', itemIndex) as string;
				const vin = checkVin(this.getNode(), this.getNodeParameter('vin', itemIndex), itemIndex);
				const build = OPERATIONS[operation];
				if (!build) {
					throw new NodeOperationError(this.getNode(), `Unknown operation: ${operation}`, { itemIndex });
				}
				const { method, path, body, qs } = build(
					(name) => this.getNodeParameter(name, itemIndex) as IDataObject[string],
				);
				const result = await teslemetryRequest(this, method, `/api/1/vehicles/${vin}/${path}`, {
					body,
					qs,
					itemIndex,
				});
				const failure = commandFailure(result);
				if (failure) {
					throw new NodeOperationError(this.getNode(), failure, { itemIndex });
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
