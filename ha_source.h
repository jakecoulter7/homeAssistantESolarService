/* Home Assistant Supervisor state API adapter. Included after the daemon helpers. */
#include <curl/curl.h>
#include <json-c/json.h>

typedef struct {
    const char *entity, *key, *unit;
    int decimals;
} HaField;

static const HaField haInv[] = {
    {"sensor.solaredge_i1_ac_current", "ac_current_a", "A", 2},
    {"sensor.solaredge_i1_ac_current_a", "ac_current_l1_a", "A", 2},
    {"sensor.solaredge_i1_ac_current_b", "ac_current_l2_a", "A", 2},
    {"sensor.solaredge_i1_ac_current_c", "ac_current_l3_a", "A", 2},
    {"sensor.solaredge_i1_ac_voltage_an", "ac_voltage_l1_v", "V", 1},
    {"sensor.solaredge_i1_ac_voltage_bn", "ac_voltage_l2_v", "V", 1},
    {"sensor.solaredge_i1_ac_voltage_cn", "ac_voltage_l3_v", "V", 1},
    {"sensor.solaredge_i1_ac_power", "ac_power_w", "W", 0},
    {"sensor.solaredge_i1_ac_frequency", "frequency_hz", "Hz", 2},
    {"sensor.solaredge_i1_ac_apparent_power", "apparent_power_va", "VA", 0},
    {"sensor.solaredge_i1_ac_reactive_power", "reactive_power_var", "var", 0},
    {"sensor.solaredge_i1_ac_power_factor", "power_factor_pct", "%", 1},
    {"sensor.solaredge_i1_ac_energy", "energy_total_kwh", "kWh", 2},
    {"sensor.solaredge_i1_dc_voltage", "dc_voltage_v", "V", 1},
    {"sensor.solaredge_i1_dc_current", "dc_current_a", "A", 2},
    {"sensor.solaredge_i1_dc_power", "dc_power_w", "W", 0},
    {"sensor.solaredge_i1_temp_sink", "heatsink_temp_c", "°C", 1}
};
static const HaField haMeter[] = {
    {"sensor.solaredge_i1_m1_ac_current", "current_a", "A", 2},
    {"sensor.solaredge_i1_m1_ac_current_a", "current_l1_a", "A", 2},
    {"sensor.solaredge_i1_m1_ac_current_b", "current_l2_a", "A", 2},
    {"sensor.solaredge_i1_m1_ac_current_c", "current_l3_a", "A", 2},
    {"sensor.solaredge_i1_m1_ac_voltage_an", "voltage_l1_v", "V", 1},
    {"sensor.solaredge_i1_m1_ac_voltage_bn", "voltage_l2_v", "V", 1},
    {"sensor.solaredge_i1_m1_ac_voltage_cn", "voltage_l3_v", "V", 1},
    {"sensor.solaredge_i1_m1_ac_frequency", "frequency_hz", "Hz", 2},
    {"sensor.solaredge_i1_m1_ac_power", "power_w", "W", 0},
    {"sensor.solaredge_i1_m1_ac_power_a", "power_l1_w", "W", 0},
    {"sensor.solaredge_i1_m1_ac_power_b", "power_l2_w", "W", 0},
    {"sensor.solaredge_i1_m1_ac_power_c", "power_l3_w", "W", 0},
    {"sensor.solaredge_i1_m1_ac_apparent_power", "apparent_power_va", "VA", 0},
    {"sensor.solaredge_i1_m1_ac_reactive_power", "reactive_power_var", "var", 0},
    {"sensor.solaredge_i1_m1_ac_power_factor", "power_factor_pct", "%", 1},
    {"sensor.solaredge_i1_m1_ac_energy_exported", "energy_exported_kwh", "kWh", 2},
    {"sensor.solaredge_i1_m1_ac_energy_imported", "energy_imported_kwh", "kWh", 2}
};
static const HaField haBattery[] = {
    {"sensor.solaredge_i1_b1_average_temperature", "temp_avg_c", "°C", 1},
    {"sensor.solaredge_i1_b1_max_temperature", "temp_max_c", "°C", 1},
    {"sensor.solaredge_i1_b1_dc_voltage", "voltage_v", "V", 1},
    {"sensor.solaredge_i1_b1_dc_current", "current_a", "A", 2},
    {"sensor.solaredge_i1_b1_dc_power", "power_w", "W", 0},
    {"sensor.solaredge_i1_b1_energy_export", "lifetime_export_kwh", "kWh", 2},
    {"sensor.solaredge_i1_b1_energy_import", "lifetime_import_kwh", "kWh", 2},
    {"sensor.solaredge_i1_b1_maximum_energy", "max_energy_kwh", "kWh", 2},
    {"sensor.solaredge_i1_b1_available_energy", "available_energy_kwh", "kWh", 2},
    {"sensor.solaredge_i1_b1_state_of_health", "soh_pct", "%", 1},
    {"sensor.solaredge_i1_b1_state_of_energy", "soc_pct", "%", 1}
};

static size_t haWrite(char *p, size_t size, size_t count, void *arg) {
    Sb *b = arg;
    if (size && count > SIZE_MAX / size) return 0;
    size_t n = size * count;
    if (n > 8 * 1024 * 1024 || b->n > 8 * 1024 * 1024 - n) return 0;
    sbGrow(b, n);
    if (!b->p) return 0;
    memcpy(b->p + b->n, p, n);
    b->n += n;
    b->p[b->n] = 0;
    return n;
}

static struct json_object *haFetch(void) {
    const char *token = getenv("SUPERVISOR_TOKEN");
    if (!token || !*token || strpbrk(token, "\r\n")) {
        Log("Home Assistant: SUPERVISOR_TOKEN missing or invalid");
        return NULL;
    }
    CURL *curl = curl_easy_init();
    if (!curl) { Log("Home Assistant: cannot initialise HTTP client"); return NULL; }
    size_t n = strlen(token) + sizeof("Authorization: Bearer ");
    char *auth = malloc(n);
    if (!auth) { curl_easy_cleanup(curl); return NULL; }
    snprintf(auth, n, "Authorization: Bearer %s", token);
    struct curl_slist *headers = curl_slist_append(NULL, auth);
    free(auth);
    if (!headers) { curl_easy_cleanup(curl); return NULL; }
    Sb body = {0};
    curl_easy_setopt(curl, CURLOPT_URL, "http://supervisor/core/api/states");
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_NOPROXY, "*");
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 3L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, 10L);
    curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, haWrite);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &body);
    CURLcode result = curl_easy_perform(curl);
    long status = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    if (result != CURLE_OK || status != 200) {
        Log("Home Assistant: states request failed (HTTP %ld, curl %d)", status, (int)result);
        sbFree(&body);
        return NULL;
    }
    struct json_tokener *tok = json_tokener_new();
    struct json_object *states = tok && body.p ? json_tokener_parse_ex(tok, body.p, (int)body.n) : NULL;
    if (!tok || json_tokener_get_error(tok) != json_tokener_success ||
        !states || !json_object_is_type(states, json_type_array)) {
        Log("Home Assistant: invalid states response");
        if (states) json_object_put(states);
        states = NULL;
    } else {
        size_t end = json_tokener_get_parse_end(tok);
        while (end < body.n && isspace((unsigned char)body.p[end])) end++;
        if (end != body.n) { Log("Home Assistant: trailing data in states response"); json_object_put(states); states = NULL; }
    }
    if (tok) json_tokener_free(tok);
    sbFree(&body);
    return states;
}

static double haValue(struct json_object *states, const HaField *field) {
    if (!states) return NAN;
    size_t n = json_object_array_length(states);
    for (size_t i = 0; i < n; i++) {
        struct json_object *item = json_object_array_get_idx(states, i), *id, *state, *attrs, *unit;
        if (!item || !json_object_object_get_ex(item, "entity_id", &id) ||
            !json_object_is_type(id, json_type_string) || strcmp(json_object_get_string(id), field->entity)) continue;
        if (!json_object_object_get_ex(item, "state", &state) || !json_object_is_type(state, json_type_string) ||
            !json_object_object_get_ex(item, "attributes", &attrs) ||
            !json_object_object_get_ex(attrs, "unit_of_measurement", &unit) ||
            !json_object_is_type(unit, json_type_string) || strcmp(json_object_get_string(unit), field->unit)) return NAN;
        const char *s = json_object_get_string(state);
        char *end;
        errno = 0;
        double v = strtod(s, &end);
        while (isspace((unsigned char)*end)) end++;
        if (end == s || *end || errno || !isfinite(v)) return NAN;
        if (!strcmp(field->unit, "kWh") && v < 0) return NAN;
        return v;
    }
    return NAN;
}

static void haFields(J *out, struct json_object *states, const HaField *fields, size_t n, double *values) {
    for (size_t i = 0; i < n; i++) {
        values[i] = haValue(states, &fields[i]);
        jNum(out, fields[i].key, values[i], fields[i].decimals);
    }
}

static void haStatus(J *out, struct json_object *states, const char *entity, bool battery) {
    bool found = false;
    uint32_t status = 0;
    size_t n = states ? json_object_array_length(states) : 0;
    for (size_t i = 0; i < n; i++) {
        struct json_object *item = json_object_array_get_idx(states, i), *id, *state, *attrs, *value;
        if (!item || !json_object_object_get_ex(item, "entity_id", &id) ||
            !json_object_is_type(id, json_type_string) || strcmp(json_object_get_string(id), entity)) continue;
        if (json_object_object_get_ex(item, "state", &state) && json_object_is_type(state, json_type_string) &&
            strcmp(json_object_get_string(state), "unavailable") && strcmp(json_object_get_string(state), "unknown") &&
            json_object_object_get_ex(item, "attributes", &attrs) &&
            json_object_object_get_ex(attrs, "status_value", &value) && json_object_is_type(value, json_type_int)) {
            int64_t v = json_object_get_int64(value);
            if (v >= 0 && v <= (battery ? UINT32_MAX : UINT16_MAX)) { status = (uint32_t)v; found = true; }
        }
        break;
    }
    if (found) {
        jInt(out, "status", status);
        jStr(out, "status_text", battery ? batStatus(status) : invStatus((uint16_t)status));
    } else {
        jKey(out, "status"); sbPut(out->b, "null");
        jKey(out, "status_text"); sbPut(out->b, "null");
    }
}

static void haRead(Sb *inv, Sb *met, Sb *bat, double *ac, double *grid, double *battery,
                   double *soc, double *volts, double *cnt) {
    struct json_object *states = haFetch();
    double iv[sizeof(haInv)/sizeof(*haInv)], mv[sizeof(haMeter)/sizeof(*haMeter)],
           bv[sizeof(haBattery)/sizeof(*haBattery)];
    sbPut(inv, "[{");
    J io = {inv, 0}; jInt(&io, "unit", 1);
    haFields(&io, states, haInv, sizeof(haInv)/sizeof(*haInv), iv);
    jBool(&io, "ok", !isnan(iv[7]));
    jNum(&io, "efficiency_pct", !isnan(iv[7]) && iv[15] > 50 ? iv[7] / iv[15] * 100 : NAN, 1);
    haStatus(&io, states, "sensor.solaredge_i1_status", false);
    sbPut(inv, "}]");
    sbPut(met, "[{");
    J mo = {met, 0}; jInt(&mo, "index", 1); jInt(&mo, "unit", 1);
    haFields(&mo, states, haMeter, sizeof(haMeter)/sizeof(*haMeter), mv);
    jBool(&mo, "ok", !isnan(mv[8]));
    sbPut(met, "}]");
    sbPut(bat, "{");
    J bo = {bat, 0}; jInt(&bo, "unit", 1);
    haFields(&bo, states, haBattery, sizeof(haBattery)/sizeof(*haBattery), bv);
    jBool(&bo, "ok", !isnan(bv[4]));
    haStatus(&bo, states, "sensor.solaredge_i1_b1_status", true);
    sbPut(bat, "}");
    *ac = iv[7]; *grid = mv[8]; *battery = bv[4]; *soc = bv[10];
    memcpy(volts, &mv[4], 3 * sizeof(double));
    cnt[C_AC] = iv[12]; cnt[C_EXP] = mv[15]; cnt[C_IMP] = mv[16];
    cnt[C_CHG] = bv[6]; cnt[C_DIS] = bv[5];
    if (states) {
        if (isnan(*ac) || isnan(*grid) || isnan(*battery) || isnan(*soc) ||
            isnan(cnt[C_AC]) || isnan(cnt[C_EXP]) || isnan(cnt[C_IMP]) || isnan(cnt[C_CHG]) || isnan(cnt[C_DIS]))
            Log("Home Assistant: one or more primary entities unavailable, non-numeric or in unexpected units");
        json_object_put(states);
    }
}
