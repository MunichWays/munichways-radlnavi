-- Bicycle profile

api_version = 4

Set = require('lib/set')
Sequence = require('lib/sequence')
Handlers = require("lib/way_handlers")
find_access_tag = require("lib/access").find_access_tag
limit = require("lib/maxspeed").limit
local conditional_access = require("conditional_access")
local guidance_way_type = require("guidance_way_type")
local cycling_attributes = require("cycling_attributes")
local cycling_rating = require("cycling_rating")

local WAY_CLASS_BICYCLE = 1
local WAY_CLASS_QUIET = 2
local WAY_CLASS_TERTIARY = 3
local WAY_CLASS_MAJOR = 4
local MAJOR_ROAD_CROSSING_PENALTY = 30

-- Resolve each cycling attribute independently. Even an unrecognized
-- cycleway-specific value takes precedence; speed/cost tables decide whether
-- that value has an effect, rather than falling back to the carriageway.
local function get_cycling_tag(way, key, forward)
  return cycling_attributes.resolve(way, key, forward ~= false).value
end

-- MunichWays ratings (class:bicycle) as a factor on the routing rate.
-- RADLNAVI_CLASS_BICYCLE selects the source for comparison builds (#57):
--   use     (default, production) class:bicycle, untagged ways 0.55
--   ignore  no rating at all, every way 0.55
--   formula Universalformel from cycling_rating.lua instead of class:bicycle
local CLASS_BICYCLE_PENALTY = {
  ["-3"] = 0, ["-2"] = 0.25, ["-1"] = 0.45, ["1"] = 0.8, ["2"] = 1, ["3"] = 1.2,
}
local FORMULA_PENALTY = {[-2] = 0.25, [-1] = 0.45, [1] = 0.8, [2] = 1}
local UNRATED_PENALTY = 0.55
local CLASS_BICYCLE_MODE = os.getenv("RADLNAVI_CLASS_BICYCLE")
if CLASS_BICYCLE_MODE == nil or CLASS_BICYCLE_MODE == "" then
  CLASS_BICYCLE_MODE = "use"
end
if CLASS_BICYCLE_MODE ~= "use" and CLASS_BICYCLE_MODE ~= "ignore"
  and CLASS_BICYCLE_MODE ~= "formula" then
  error("RADLNAVI_CLASS_BICYCLE must be use, ignore or formula, not " .. CLASS_BICYCLE_MODE)
end
-- Sidepaths, tram rails and bus routes per way id, found by rating_report.py
-- at build time: OSRM sees one way at a time and cannot tell.
local FORMULA_CONTEXT = CLASS_BICYCLE_MODE == "formula" and require("cycling_context") or {}

local function munichways_rating_penalty(way)
  if CLASS_BICYCLE_MODE == "use" then
    return CLASS_BICYCLE_PENALTY[way:get_value_by_key("class:bicycle")] or UNRATED_PENALTY
  end
  if CLASS_BICYCLE_MODE == "formula" then
    local options = cycling_rating.context_options(FORMULA_CONTEXT[way:id()],
      {ignore_class_bicycle = true})
    local rating = cycling_rating.rate(way, options).rating
    return FORMULA_PENALTY[rating] or UNRATED_PENALTY
  end
  return UNRATED_PENALTY
end

function setup()
  local default_speed = 20
  local walking_speed = 4

  return {
    properties = {
      u_turn_penalty                = 20,
      -- Keep short, distinct decisions visible. OSRM's default (30 m) merges
      -- the right/left turns at Bergmannstraße/Landsberger Straße into one step.
      max_collapse_distance         = 0,
      traffic_light_penalty         = 6,
      weight_name                   = 'cyclability',
      --weight_name                   = 'duration',
      process_call_tagless_node     = false,
      max_speed_for_map_matching    = 40/3.6, -- kmph -> m/s
      use_turn_restrictions         = true,
      continue_straight_at_waypoint = false,
      mode_change_penalty           = 30,
    },

    default_mode              = mode.cycling,
    default_speed             = default_speed,
    walking_speed             = walking_speed,
    -- Shared by both variants: one metre of stairs costs at least 20 ordinary
    -- metres. Keep the actual stair speed separate so ETA stays meaningful.
    steps_distance_penalty    = 20,
    pushing_distance_penalty  = 10,
    oneway_handling           = true,
    turn_penalty              = 6,
    turn_bias                 = 1.4,
    use_public_transport      = false,

    allowed_start_modes = Set {
      mode.cycling,
      mode.pushing_bike
    },

    barrier_whitelist = Set {
      'sump_buster',
      'bus_trap',
      'cycle_barrier',
      'bollard',
      'entrance',
      'cattle_grid',
      'border_control',
      'toll_booth',
      'sally_port',
      'gate',
      'lift_gate',
      'no',
      'block',
      'kerb',
      -- Limits the height of motor vehicles only; bicycles pass below.
      'height_restrictor'
    },

    access_tag_whitelist = Set {
      'yes',
      'permissive',
      'designated'
    },

    access_tag_blacklist = Set {
      'no',
      'private',
      'agricultural',
      'forestry',
      'delivery'
    },

    restricted_access_tag_list = Set { },

    restricted_highway_whitelist = Set { },

    -- tags disallow access to in combination with highway=service
    service_access_tag_blacklist = Set { },

    construction_whitelist = Set {
      'no',
      'widening',
      'minor',
    },

    access_tags_hierarchy = Sequence {
      'bicycle',
      'vehicle',
      'access'
    },

    restrictions = Set {
      'bicycle'
    },

    highway_turn_classification = {
      cycleway = WAY_CLASS_BICYCLE,
      path = WAY_CLASS_BICYCLE,
      footway = WAY_CLASS_BICYCLE,
      pedestrian = WAY_CLASS_BICYCLE,
      residential = WAY_CLASS_QUIET,
      living_street = WAY_CLASS_QUIET,
      service = WAY_CLASS_QUIET,
      unclassified = WAY_CLASS_QUIET,
      road = WAY_CLASS_QUIET,
      tertiary = WAY_CLASS_TERTIARY,
      tertiary_link = WAY_CLASS_TERTIARY,
      secondary = WAY_CLASS_MAJOR,
      secondary_link = WAY_CLASS_MAJOR,
      primary = WAY_CLASS_MAJOR,
      primary_link = WAY_CLASS_MAJOR,
      trunk = WAY_CLASS_MAJOR,
      trunk_link = WAY_CLASS_MAJOR,
    },

    access_turn_classification = {},

    cycleway_tags = Set {
      'track',
      'lane',
      'share_busway',
      'sharrow',
      'shared',
      'shared_lane'
    },

    opposite_cycleway_tags = Set {
      'opposite',
      'opposite_lane',
      'opposite_track',
    },

    -- reduce the driving speed by 30% for unsafe roads
    -- only used for cyclability metric
    unsafe_highway_list = {
      primary = 0.5,
      secondary = 0.65,
      tertiary = 0.8,
      primary_link = 0.5,
      secondary_link = 0.65,
      tertiary_link = 0.8,
    },

    service_penalties = {
      alley             = 0.5,
    },

    bicycle_speeds = {
      cycleway = default_speed,
      primary = default_speed,
      primary_link = default_speed,
      secondary = default_speed,
      secondary_link = default_speed,
      tertiary = default_speed,
      tertiary_link = default_speed,
      residential = default_speed,
      unclassified = default_speed,
      living_street = default_speed,
      road = default_speed,
      service = default_speed,
      track = 18,
      path = 18
    },

    pedestrian_speeds = {
      footway = walking_speed,
      pedestrian = walking_speed,
      steps = 2
    },

    railway_speeds = {
      train = 10,
      railway = 10,
      subway = 10,
      light_rail = 10,
      monorail = 10,
      tram = 10
    },

    platform_speeds = {
      platform = walking_speed
    },

    amenity_speeds = {
      parking = 10,
      parking_entrance = 10
    },

    man_made_speeds = {
      pier = walking_speed
    },

    route_speeds = {
      ferry = 5
    },

    bridge_speeds = {
      movable = 5
    },

    surface_speeds = {
      asphalt = default_speed,
      chipseal = default_speed,
      concrete = default_speed,
      ["concrete:lanes"] = default_speed,
      compacted = default_speed,
      fine_gravel = 19,
      paving_stones = 19,
      ["cobblestone:flattened"] = 18,
      sett = 9,
      pebblestone = 16,
      cobblestone = 15,
      earth = 13,
      dirt = 10,
      unhewn_cobblestone = 10,
      unpaved = 6,
      gravel = 6,
      ground = 6,
      grass = 6,
      mud = 3,
      sand = 3,
      wood = 10,
      metal = 10,
      grass_paver = 6,
      woodchips = 3
    },

    classes = Sequence {
        'ferry', 'tunnel', 'cycleway', 'road'
    },

    -- Which classes should be excludable
    -- This increases memory usage so its disabled by default.
    excludable = Sequence {
--        Set {'ferry'}
    },

    tracktype_speeds = {
    },

    smoothness_speeds = {
      excellent = 1.0,
      good = 1.0,
      intermediate = 0.9,
      bad = 0.7,
      very_bad = 0.5,
    },

    avoid = Set {
      'impassable',
      'construction',
      'proposed',
      'motorroad'
    }
  }
end

local function parse_maxspeed(source)
    if not source then
        return 0
    end
    local n = tonumber(source:match("%d*"))
    if not n then
        n = 0
    end
    if string.match(source, "mph") or string.match(source, "mp/h") then
        n = (n*1609)/1000
    end
    return n
end

function process_node(profile, node, result)
  -- Ignore expired or not-yet-active event entrances without deleting them
  -- from OSM. In particular, an old bicycle=no must not split a public way.
  if conditional_access.element_is_inactive(node) then return end

  -- parse access and barrier tags
  local highway = node:get_value_by_key("highway")
  local is_crossing = highway and highway == "crossing"

  local access = find_access_tag(node, profile.access_tags_hierarchy)
  if access and access ~= "" then
    -- access restrictions on crossing nodes are not relevant for
    -- the traffic on the road
    if profile.access_tag_blacklist[access] and not is_crossing then
      result.barrier = true
    end
  else
    local barrier = node:get_value_by_key("barrier")
    if barrier and "" ~= barrier then
      local sensory = node:get_value_by_key("sensory")
      local audible_fence = barrier == "fence" and sensory and
        (sensory == "audible" or sensory == "audio")
      if not profile.barrier_whitelist[barrier] and not audible_fence then
        result.barrier = true
      end
    end
  end

  -- Keep carriageway signals and signalized bicycle crossings separate. The
  -- matching obstacle is selected later from the incoming way class.
  local direction_tag = node:get_value_by_key("traffic_signals:direction") or
    node:get_value_by_key("direction")
  local obstacle_direction_value = obstacle_direction.both
  if direction_tag == "forward" then
    obstacle_direction_value = obstacle_direction.forward
  elseif direction_tag == "backward" then
    obstacle_direction_value = obstacle_direction.backward
  end

  if highway == "traffic_signals" then
    obstacle_map:add(node, Obstacle.new(
      obstacle_type.traffic_signals,
      obstacle_direction_value,
      0,
      0
    ))
  elseif highway == "crossing" and
      node:get_value_by_key("crossing") == "traffic_signals" then
    obstacle_map:add(node, Obstacle.new(
      obstacle_type.crossing,
      obstacle_direction_value,
      0,
      0
    ))
  end

  local railway = node:get_value_by_key("railway")
  if railway and railway == "level_crossing" then
    obstacle_map:add(node, Obstacle.new(
      obstacle_type.stop,
      obstacle_direction.both,
      0,
      0
    ))
  end
end

function handle_bicycle_tags(profile,way,result,data)
    -- initial routability check, filters out buildings, boundaries, etc
  data.route = way:get_value_by_key("route")
  data.man_made = way:get_value_by_key("man_made")
  data.railway = way:get_value_by_key("railway")
  data.amenity = way:get_value_by_key("amenity")
  data.public_transport = way:get_value_by_key("public_transport")
  data.bridge = way:get_value_by_key("bridge")

  if (not data.highway or data.highway == '') and
  (not data.route or data.route == '') and
  (not profile.use_public_transport or not data.railway or data.railway=='') and
  (not data.amenity or data.amenity=='') and
  (not data.man_made or data.man_made=='') and
  (not data.public_transport or data.public_transport=='') and
  (not data.bridge or data.bridge=='')
  then
    return false
  end

  data.bicycle_conditional = way:get_value_by_key("bicycle:conditional")
  local conditionally_forbidden, condition_supported =
    conditional_access.bicycle_is_forbidden(data.bicycle_conditional)
  if data.bicycle_conditional and not condition_supported then
    print("WARNING: unsupported bicycle:conditional on OSM way " ..
      tostring(way:id()) .. ": " .. data.bicycle_conditional)
  end
  if conditionally_forbidden then
    return false
  end

  -- access
  data.access = find_access_tag(way, profile.access_tags_hierarchy)
  if data.access and profile.access_tag_blacklist[data.access] then
    return false
  end

  -- other tags
  data.junction = way:get_value_by_key("junction")
  data.maxspeed = parse_maxspeed(way:get_value_by_key ( "maxspeed") )
  data.maxspeed_forward = parse_maxspeed(way:get_value_by_key( "maxspeed:forward"))
  data.maxspeed_backward = parse_maxspeed(way:get_value_by_key( "maxspeed:backward"))
  data.barrier = way:get_value_by_key("barrier")
  data.oneway = way:get_value_by_key("oneway")
  data.oneway_bicycle = way:get_value_by_key("oneway:bicycle")
  data.cycleway = way:get_value_by_key("cycleway")
  data.cycleway_left = way:get_value_by_key("cycleway:left")
  data.cycleway_right = way:get_value_by_key("cycleway:right")
  data.duration = way:get_value_by_key("duration")
  data.service = way:get_value_by_key("service")
  data.foot = way:get_value_by_key("foot")
  data.foot_forward = way:get_value_by_key("foot:forward")
  data.foot_backward = way:get_value_by_key("foot:backward")
  data.bicycle = way:get_value_by_key("bicycle")

  speed_handler(profile,way,result,data)

  oneway_handler(profile,way,result,data)

  cycleway_handler(profile,way,result,data)

  bike_push_handler(profile,way,result,data)


  -- maxspeed
  limit( result, data.maxspeed, data.maxspeed_forward, data.maxspeed_backward )

  -- not routable if no speed assigned
  -- this avoid assertions in debug builds
  if result.forward_speed <= 0 and result.duration <= 0 then
    result.forward_mode = mode.inaccessible
  end
  if result.backward_speed <= 0 and result.duration <= 0 then
    result.backward_mode = mode.inaccessible
  end

  safety_handler(profile,way,result,data)
end



function speed_handler(profile,way,result,data)

  data.way_type_allows_pushing = false

  -- speed
  local bridge_speed = profile.bridge_speeds[data.bridge]
  if (bridge_speed and bridge_speed > 0) then
    data.highway = data.bridge
    if data.duration and durationIsValid(data.duration) then
      result.duration = math.max( parseDuration(data.duration), 1 )
    end
    result.forward_speed = bridge_speed
    result.backward_speed = bridge_speed
    data.way_type_allows_pushing = true
  elseif profile.route_speeds[data.route] then
    -- ferries (doesn't cover routes tagged using relations)
    result.forward_mode = mode.ferry
    result.backward_mode = mode.ferry
    if data.duration and durationIsValid(data.duration) then
      result.duration = math.max( 1, parseDuration(data.duration) )
    else
       result.forward_speed = profile.route_speeds[data.route]
       result.backward_speed = profile.route_speeds[data.route]
    end
  -- railway platforms (old tagging scheme)
  elseif data.railway and profile.platform_speeds[data.railway] then
    result.forward_speed = profile.platform_speeds[data.railway]
    result.backward_speed = profile.platform_speeds[data.railway]
    data.way_type_allows_pushing = true
  -- public_transport platforms (new tagging platform)
  elseif data.public_transport and profile.platform_speeds[data.public_transport] then
    result.forward_speed = profile.platform_speeds[data.public_transport]
    result.backward_speed = profile.platform_speeds[data.public_transport]
    data.way_type_allows_pushing = true
  -- railways
  elseif profile.use_public_transport and data.railway and profile.railway_speeds[data.railway] and profile.access_tag_whitelist[data.access] then
    result.forward_mode = mode.train
    result.backward_mode = mode.train
    result.forward_speed = profile.railway_speeds[data.railway]
    result.backward_speed = profile.railway_speeds[data.railway]
  elseif data.amenity and profile.amenity_speeds[data.amenity] then
    -- parking areas
    result.forward_speed = profile.amenity_speeds[data.amenity]
    result.backward_speed = profile.amenity_speeds[data.amenity]
    data.way_type_allows_pushing = true
  elseif profile.bicycle_speeds[data.highway] then
    -- regular ways
    result.forward_speed = profile.bicycle_speeds[data.highway]
    result.backward_speed = profile.bicycle_speeds[data.highway]
    data.way_type_allows_pushing = true
  elseif data.access and profile.access_tag_whitelist[data.access]  then
    -- unknown way, but valid access tag
    result.forward_speed = profile.default_speed
    result.backward_speed = profile.default_speed
    data.way_type_allows_pushing = true
  end
end

function oneway_handler(profile,way,result,data)
  -- oneway
  data.implied_oneway = data.junction == "roundabout" or data.junction == "circular" or data.highway == "motorway"
  data.reverse = false

  if data.oneway_bicycle == "yes" or data.oneway_bicycle == "1" or data.oneway_bicycle == "true" then
    result.backward_mode = mode.inaccessible
  elseif data.oneway_bicycle == "no" or data.oneway_bicycle == "0" or data.oneway_bicycle == "false" then
   -- prevent other cases
  elseif data.oneway_bicycle == "-1" then
    result.forward_mode = mode.inaccessible
    data.reverse = true
  elseif data.oneway == "yes" or data.oneway == "1" or data.oneway == "true" then
    result.backward_mode = mode.inaccessible
  elseif data.oneway == "no" or data.oneway == "0" or data.oneway == "false" then
    -- prevent other cases
  elseif data.oneway == "-1" then
    result.forward_mode = mode.inaccessible
    data.reverse = true
  elseif data.implied_oneway then
    result.backward_mode = mode.inaccessible
  end
  data.forward_oneway_blocked = result.forward_mode == mode.inaccessible
  data.backward_oneway_blocked = result.backward_mode == mode.inaccessible
end

function cycleway_handler(profile,way,result,data)
  -- cycleway
  data.has_cycleway_forward = false
  data.has_cycleway_backward = false
  data.is_twoway = result.forward_mode ~= mode.inaccessible and result.backward_mode ~= mode.inaccessible and not data.implied_oneway

  -- cycleways on normal roads
  if data.is_twoway then
    if data.cycleway and profile.cycleway_tags[data.cycleway] then
      data.has_cycleway_backward = true
      data.has_cycleway_forward = true
    end
    if (data.cycleway_right and profile.cycleway_tags[data.cycleway_right]) or (data.cycleway_left and profile.opposite_cycleway_tags[data.cycleway_left]) then
      data.has_cycleway_forward = true
    end
    if (data.cycleway_left and profile.cycleway_tags[data.cycleway_left]) or (data.cycleway_right and profile.opposite_cycleway_tags[data.cycleway_right]) then
      data.has_cycleway_backward = true
    end
  else
    local has_twoway_cycleway = (data.cycleway and profile.opposite_cycleway_tags[data.cycleway]) or (data.cycleway_right and profile.opposite_cycleway_tags[data.cycleway_right]) or (data.cycleway_left and profile.opposite_cycleway_tags[data.cycleway_left])
    local has_opposite_cycleway = (data.cycleway_left and profile.opposite_cycleway_tags[data.cycleway_left]) or (data.cycleway_right and profile.opposite_cycleway_tags[data.cycleway_right])
    local has_oneway_cycleway = (data.cycleway and profile.cycleway_tags[data.cycleway]) or (data.cycleway_right and profile.cycleway_tags[data.cycleway_right]) or (data.cycleway_left and profile.cycleway_tags[data.cycleway_left])

    -- set cycleway even though it is an one-way if opposite is tagged
    if has_twoway_cycleway then
      data.has_cycleway_backward = true
      data.has_cycleway_forward = true
    elseif has_opposite_cycleway then
      if not data.reverse then
        data.has_cycleway_backward = true
      else
        data.has_cycleway_forward = true
      end
    elseif has_oneway_cycleway then
      if not data.reverse then
        data.has_cycleway_forward = true
      else
        data.has_cycleway_backward = true
      end

    end
  end

  if data.has_cycleway_backward then
    result.backward_mode = mode.cycling
    result.backward_speed = profile.bicycle_speeds["cycleway"]
  end

  if data.has_cycleway_forward then
    result.forward_mode = mode.cycling
    result.forward_speed = profile.bicycle_speeds["cycleway"]
  end
end

function bike_push_handler(profile,way,result,data)
  -- Preserve the cycling directions after explicit counterflow exceptions have
  -- been applied. Do not turn a forbidden cycling direction into a shortcut by
  -- silently switching to pushing on the same mapped way.
  local forward_blocked = data.forward_oneway_blocked and not data.has_cycleway_forward
  local backward_blocked = data.backward_oneway_blocked and not data.has_cycleway_backward
  -- pushing bikes - if no other mode found
  if result.forward_mode == mode.inaccessible or result.backward_mode == mode.inaccessible or
    result.forward_speed == -1 or result.backward_speed == -1 then
    if data.foot ~= 'no' then
      local push_forward_speed = nil
      local push_backward_speed = nil

      if profile.pedestrian_speeds[data.highway] then
        push_forward_speed = profile.pedestrian_speeds[data.highway]
        push_backward_speed = profile.pedestrian_speeds[data.highway]
      elseif data.man_made and profile.man_made_speeds[data.man_made] then
        push_forward_speed = profile.man_made_speeds[data.man_made]
        push_backward_speed = profile.man_made_speeds[data.man_made]
      else
        if data.foot == 'yes' then
          push_forward_speed = profile.walking_speed
          if not data.implied_oneway then
            push_backward_speed = profile.walking_speed
          end
        elseif data.foot_forward == 'yes' then
          push_forward_speed = profile.walking_speed
        elseif data.foot_backward == 'yes' then
          push_backward_speed = profile.walking_speed
        elseif data.way_type_allows_pushing then
          push_forward_speed = profile.walking_speed
          if not data.implied_oneway then
            push_backward_speed = profile.walking_speed
          end
        end
      end

      if push_forward_speed and (result.forward_mode == mode.inaccessible or result.forward_speed == -1) then
        result.forward_mode = mode.pushing_bike
        result.forward_speed = push_forward_speed
      end
      if push_backward_speed and (result.backward_mode == mode.inaccessible or result.backward_speed == -1)then
        result.backward_mode = mode.pushing_bike
        result.backward_speed = push_backward_speed
      end

    end

  end

  -- dismount
  if data.bicycle == "dismount" then
    result.forward_mode = mode.pushing_bike
    result.backward_mode = mode.pushing_bike
    result.forward_speed = profile.walking_speed
    result.backward_speed = profile.walking_speed
  end
  -- foot=use_sidepath requires the separately mapped pedestrian connection.
  local pushing_forbidden = data.foot == 'no' or data.foot == 'use_sidepath'
  if forward_blocked or (pushing_forbidden and result.forward_mode == mode.pushing_bike) then
    result.forward_mode = mode.inaccessible
    result.forward_speed = 0
  end
  if backward_blocked or (pushing_forbidden and result.backward_mode == mode.pushing_bike) then
    result.backward_mode = mode.inaccessible
    result.backward_speed = 0
  end
end

function safety_handler(profile,way,result,data)
  -- convert duration into cyclability
  if profile.properties.weight_name == 'cyclability' or profile.properties.weight_name == 'relaxed_cycling' then
    local safety_penalty = profile.unsafe_highway_list[data.highway] or 1.
    local is_unsafe = safety_penalty < 1

    -- primaries that are one ways are probably huge primaries where the lanes need to be separated
    if is_unsafe and data.highway == 'primary' and not data.is_twoway then
      safety_penalty = safety_penalty * 0.5
    end
    if is_unsafe and data.highway == 'secondary' and not data.is_twoway then
      safety_penalty = safety_penalty * 0.6
    end

    local forward_is_unsafe = is_unsafe and not data.has_cycleway_forward
    local backward_is_unsafe = is_unsafe and not data.has_cycleway_backward
    local is_undesireable = data.highway == "service" and profile.service_penalties[data.service]
    local forward_penalty = 1.
    local backward_penalty = 1.
    if forward_is_unsafe then
      forward_penalty = math.min(forward_penalty, safety_penalty)
    end
    if backward_is_unsafe then
       backward_penalty = math.min(backward_penalty, safety_penalty)
    end

    if is_undesireable then
       forward_penalty = math.min(forward_penalty, profile.service_penalties[data.service])
       backward_penalty = math.min(backward_penalty, profile.service_penalties[data.service])
    end

    if result.forward_speed > 0 then
      -- convert from km/h to m/s
      result.forward_rate = result.forward_speed / 3.6 * forward_penalty
    end
    if result.backward_speed > 0 then
      -- convert from km/h to m/s
      result.backward_rate = result.backward_speed / 3.6 * backward_penalty
    end
    if result.duration > 0 then
      result.weight = result.duration / forward_penalty
    end

    if data.highway == "bicycle" then
      safety_bonus = safety_bonus + 0.2
      if result.forward_speed > 0 then
        -- convert from km/h to m/s
        result.forward_rate = result.forward_speed / 3.6 * safety_bonus
      end
      if result.backward_speed > 0 then
        -- convert from km/h to m/s
        result.backward_rate = result.backward_speed / 3.6 * safety_bonus
      end
      if result.duration > 0 then
        result.weight = result.duration / safety_bonus
      end
    end
  end
end



function process_way(profile, way, result)
  -- Both bicycle variants must stay on land, even with bicycle=yes or a
  -- fixed ferry duration. Exclude before handlers assign a mode or weight.
  if way:get_value_by_key('route') == 'ferry' then
    result.forward_mode = mode.inaccessible
    result.backward_mode = mode.inaccessible
    return
  end

  -- the initial filtering of ways based on presence of tags
  -- affects processing times significantly, because all ways
  -- have to be checked.
  -- to increase performance, prefetching and initial tag check
  -- is done directly instead of via a handler.

  -- in general we should try to abort as soon as
  -- possible if the way is not routable, to avoid doing
  -- unnecessary work. this implies we should check things that
  -- commonly forbids access early, and handle edge cases later.

  -- data table for storing intermediate values during processing

  local data = {
    -- prefetch tags
    highway = way:get_value_by_key('highway'),

    route = nil,
    man_made = nil,
    railway = nil,
    amenity = nil,
    public_transport = nil,
    bridge = nil,

    access = nil,

    junction = nil,
    maxspeed = nil,
    maxspeed_forward = nil,
    maxspeed_backward = nil,
    barrier = nil,
    oneway = nil,
    oneway_bicycle = nil,
    cycleway = nil,
    cycleway_left = nil,
    cycleway_right = nil,
    duration = nil,
    service = nil,
    foot = nil,
    foot_forward = nil,
    foot_backward = nil,
    bicycle = nil,
    bicycle_conditional = nil,

    way_type_allows_pushing = false,
    has_cycleway_forward = false,
    has_cycleway_backward = false,
    is_twoway = true,
    reverse = false,
    implied_oneway = false
  }

  local handlers = Sequence {
    -- set the default mode for this profile. if can be changed later
    -- in case it turns we're e.g. on a ferry
    WayHandlers.default_mode,

    -- check various tags that could indicate that the way is not
    -- routable. this includes things like status=impassable,
    -- toll=yes and oneway=reversible
    WayHandlers.blocked_ways,

    -- our main handler
    handle_bicycle_tags,

    -- handle turn lanes and road classification, used for guidance
    WayHandlers.classification,

    -- handle allowed start/end modes
    WayHandlers.startpoint,

    -- handle roundabouts
    WayHandlers.roundabouts,

    -- set name, ref and pronunciation
    WayHandlers.names,

    -- set classes
    WayHandlers.classes,

    -- set weight properties of the way
    WayHandlers.weights,

    -- Preserve the coarse RadlNavi way class for signal selection at turns.
    WayHandlers.way_classification_for_turn
  }

  WayHandlers.run(profile, way, result, data, handlers)
  guidance_way_type.apply(way, result)

  -- Resolve the modeled cycleway independently for each travel direction.
  -- Side attributes apply only when cycling, never to a pushing connection.
  for _, direction in ipairs({'forward', 'backward'}) do
    local speed_key = direction .. '_speed'
    local cycling = result[direction .. '_mode'] == mode.cycling
    local surface = cycling and get_cycling_tag(way, 'surface', direction == 'forward')
      or way:get_value_by_key('surface')
    local smoothness = cycling and get_cycling_tag(way, 'smoothness', direction == 'forward')
      or way:get_value_by_key('smoothness')
    if surface and profile.surface_speeds[surface] then
      result[speed_key] = math.min(profile.surface_speeds[surface], result[speed_key])
    end
    if smoothness and profile.smoothness_speeds[smoothness] then
      result[speed_key] = profile.smoothness_speeds[smoothness] * result[speed_key]
    end
  end

  -- munichways ratings
  local class_bicycle_penalty = munichways_rating_penalty(way)
  local separate_cycleway_penalty_forward = 1
  local separate_cycleway_penalty_backward = 1

  -- A separately mapped cycleway does not by itself make the carriageway
  -- illegal for bicycles. Apply only a modest directional preference for the
  -- sidepath, so a substantially shorter carriageway route can still win.
  local cycleway_both = way:get_value_by_key("cycleway:both")
  if cycleway_both == "separate" then
    separate_cycleway_penalty_forward = 0.8
    separate_cycleway_penalty_backward = 0.8
  else
    if data.cycleway_right == "separate" then
      separate_cycleway_penalty_forward = 0.8
    end
    if data.cycleway_left == "separate" then
      separate_cycleway_penalty_backward = 0.8
    end
  end

  -- Keep mandatory-sidepath carriageways in the extracted graph so their
  -- road class remains visible when a bicycle route crosses them. Mark them
  -- as restricted and prevent waypoint snapping; entering them receives
  -- OSRM's maximum turn weight in process_turn below. bicycle=no remains
  -- completely inaccessible.
  if data.bicycle == "use_sidepath" then
    result.forward_restricted = true
    result.backward_restricted = true
    result.is_startpoint = false
  elseif data.bicycle == "no" then
    result.forward_speed = 0
    result.backward_speed = 0
  end

  -- Stairs remain a last-resort connection, including bicycle=dismount.
  -- Never reopen an access exclusion or an inaccessible direction.
  if data.highway == "steps" then
    result.forward_speed = math.min(result.forward_speed, profile.pedestrian_speeds.steps)
    result.backward_speed = math.min(result.backward_speed, profile.pedestrian_speeds.steps)
  end

  if result.forward_speed > 0 then
    result.forward_rate = result.forward_speed / 3.6 * class_bicycle_penalty
      * separate_cycleway_penalty_forward
  end
  if result.backward_speed > 0 then
    result.backward_rate = result.backward_speed / 3.6 * class_bicycle_penalty
      * separate_cycleway_penalty_backward
  end
  if data.highway == "steps" then
    local stair_rate = profile.default_speed / 3.6 * class_bicycle_penalty
      / profile.steps_distance_penalty
    result.forward_rate = math.min(result.forward_rate, stair_rate)
    result.backward_rate = math.min(result.backward_rate, stair_rate)
  end
  local pushing_rate = profile.default_speed / 3.6 * class_bicycle_penalty
    / profile.pushing_distance_penalty
  if result.forward_mode == mode.pushing_bike then
    result.forward_rate = math.min(result.forward_rate, pushing_rate)
  end
  if result.backward_mode == mode.pushing_bike then
    result.backward_rate = math.min(result.backward_rate, pushing_rate)
  end
end

function process_turn(profile, turn)
  -- compute turn penalty as angle^2, with a left/right bias
  local normalized_angle = turn.angle / 90.0
  if normalized_angle >= 0.0 then
    turn.duration = normalized_angle * normalized_angle * profile.turn_penalty / profile.turn_bias
  else
    turn.duration = normalized_angle * normalized_angle * profile.turn_penalty * profile.turn_bias
  end

  if turn.is_u_turn then
    turn.duration = turn.duration + profile.properties.u_turn_penalty
  end

  local has_road_signal = obstacle_map:any(
    turn.from, turn.via, obstacle_type.traffic_signals
  )
  local has_crossing_signal = obstacle_map:any(
    turn.from, turn.via, obstacle_type.crossing
  )
  local has_stop_penalty = obstacle_map:any(
    turn.from, turn.via, obstacle_type.stop
  )
  local has_signal_penalty = has_stop_penalty

  -- A bicycle right turn does not receive an additional signal penalty. The
  -- lower bound avoids treating a gentle right-hand road bend as a turn.
  local is_right_turn = turn.angle >= 45 and turn.angle <= 135
  if not is_right_turn then
    local incoming_class = turn.source_road.highway_turn_classification
    local signal_type = obstacle_type.traffic_signals
    if incoming_class == WAY_CLASS_BICYCLE then
      signal_type = obstacle_type.crossing
    end

    if obstacle_map:any(turn.from, turn.via, signal_type) then
      has_signal_penalty = true
    end
  end
  if has_signal_penalty then
    turn.duration = turn.duration + profile.properties.traffic_light_penalty
  end
  if profile.properties.weight_name == 'cyclability' or profile.properties.weight_name == 'relaxed_cycling' then
    turn.weight = turn.duration * 2

    -- Penalize an unprotected left turn from a minor road onto a major road,
    -- or a straight crossing of a major road between minor roads. OSRM 6
    -- exposes the other intersection legs, so a crossed secondary+ can be
    -- detected even when both the source and target ways are residential.
    local source_class = turn.source_road.highway_turn_classification
    local target_class = turn.target_road.highway_turn_classification
    local is_left_turn = turn.angle <= -45 and turn.angle >= -135
    local is_straight = math.abs(turn.angle) < 45
    local is_major_road_left_turn = is_left_turn
      and ((source_class ~= WAY_CLASS_MAJOR
          and target_class == WAY_CLASS_MAJOR)
        or (source_class == WAY_CLASS_MAJOR
          and target_class ~= WAY_CLASS_MAJOR))

    local crosses_major_road = false
    if is_straight
      and source_class ~= WAY_CLASS_MAJOR
      and target_class ~= WAY_CLASS_MAJOR then
      for _, road in ipairs(turn.roads_on_the_right) do
        if road.highway_turn_classification == WAY_CLASS_MAJOR then
          crosses_major_road = true
          break
        end
      end
      if not crosses_major_road then
        for _, road in ipairs(turn.roads_on_the_left) do
          if road.highway_turn_classification == WAY_CLASS_MAJOR then
            crosses_major_road = true
            break
          end
        end
      end
    end

    if not has_road_signal
      and not has_crossing_signal
      and (is_major_road_left_turn or crosses_major_road) then
      turn.weight = turn.weight + MAJOR_ROAD_CROSSING_PENALTY
    end

    -- A use_sidepath carriageway is retained only as intersection metadata.
    -- Never let a bicycle route enter it from an unrestricted way.
    if not turn.source_restricted and turn.target_restricted then
      turn.weight = constants.max_turn_weight
    end
  elseif profile.properties.weight_name == 'fast_cycling' then
    -- Stops (including level crossings) retain their full search cost, even
    -- when a signal is present at the same node. Travel time is unchanged.
    local signal_weight = has_signal_penalty and not has_stop_penalty
      and profile.properties.traffic_light_penalty or 0
    local signal_factor = profile.traffic_light_weight_factor or 1
    turn.weight = turn.duration - signal_weight + signal_weight * signal_factor
  end
  if turn.source_mode == mode.cycling and turn.target_mode ~= mode.cycling then
    turn.weight = turn.weight + profile.properties.mode_change_penalty
  end
end

return {
  get_cycling_tag = get_cycling_tag,
  munichways_rating_penalty = munichways_rating_penalty,
  class_bicycle_mode = CLASS_BICYCLE_MODE,
  setup = setup,
  process_way = process_way,
  process_node = process_node,
  process_turn = process_turn
}
