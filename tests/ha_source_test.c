#ifdef NDEBUG
#undef NDEBUG
#endif
#define main esolard_main
#include "../esolarservice/esolard.c"
#undef main
#include <assert.h>

static void addState(struct json_object *array, const char *id, const char *value, const char *unit) {
    struct json_object *o = json_object_new_object(), *attrs = json_object_new_object();
    json_object_object_add(o, "entity_id", json_object_new_string(id));
    json_object_object_add(o, "state", json_object_new_string(value));
    json_object_object_add(attrs, "unit_of_measurement", json_object_new_string(unit));
    json_object_object_add(o, "attributes", attrs);
    json_object_array_add(array, o);
}

static struct json_object *fixture(int stage) {
    struct json_object *a = json_object_new_array();
    addState(a, "sensor.solaredge_i1_ac_power", "2000", "W");
    addState(a, "sensor.solaredge_i1_ac_energy", stage == 4 ? "101" : stage == 1 ? "100.5" : "100", "kWh");
    addState(a, "sensor.solaredge_i1_m1_ac_power", "500", "W");
    addState(a, "sensor.solaredge_i1_m1_ac_energy_exported", stage == 4 ? "40.1" : "40", "kWh");
    addState(a, "sensor.solaredge_i1_m1_ac_energy_imported", stage == 4 ? "70.2" : "70", "kWh");
    addState(a, "sensor.solaredge_i1_b1_dc_power", stage == 1 ? "unavailable" : stage == 4 ? "-3000" : "300", "W");
    addState(a, "sensor.solaredge_i1_b1_state_of_energy", "50", "%");
    addState(a, "sensor.solaredge_i1_b1_energy_import", stage == 1 ? "unknown" : stage == 4 ? "20.1" : "20", "kWh");
    addState(a, "sensor.solaredge_i1_b1_energy_export", "10", "kWh");
    addState(a, "sensor.solaredge_i1_m1_ac_voltage_an", "231.5", "V");
    addState(a, "sensor.solaredge_i1_temp_sink", "38.5", "°C");
    struct json_object *status = json_object_new_object(), *attrs = json_object_new_object();
    json_object_object_add(status, "entity_id", json_object_new_string("sensor.solaredge_i1_b1_status"));
    json_object_object_add(status, "state", json_object_new_string(stage == 1 ? "unavailable" : "charging"));
    json_object_object_add(attrs, "status_value", json_object_new_int(3));
    json_object_object_add(status, "attributes", attrs);
    json_object_array_add(a, status);
    return a;
}

static void *mockSupervisor(void *arg) {
    int listener = *(int *)arg;
    for (int i = 0; i < 7; i++) {
        int fd = accept(listener, NULL, NULL);
        assert(fd >= 0);
        char req[4096] = {0};
        size_t used = 0;
        while (used < sizeof(req) - 1 && !strstr(req, "\r\n\r\n")) {
            ssize_t n = recv(fd, req + used, sizeof(req) - used - 1, 0);
            assert(n > 0);
            used += (size_t)n;
        }
        assert(strstr(req, "GET /core/api/states HTTP/"));
        assert(strstr(req, "Authorization: Bearer test-secret\r\n"));
        struct json_object *a = fixture(i == 6 ? 1 : i);
        const char *body = i == 2 ? "{bad" : json_object_to_json_string(a);
        char head[128];
        snprintf(head, sizeof(head), "HTTP/1.1 %s\r\nContent-Length: %zu\r\nConnection: close\r\n\r\n",
                 i == 3 ? "401 Unauthorized" : "200 OK", strlen(body));
        sendAll(fd, head, strlen(head));
        sendAll(fd, body, strlen(body));
        json_object_put(a);
        close(fd);
    }
    close(listener);
    return NULL;
}

static struct json_object *snapshotJson(void) {
    Sb out = {0};
    buildJson(&out);
    assert(!strstr(out.p, "test-secret"));
    struct json_object *o = json_tokener_parse(out.p);
    sbFree(&out);
    assert(o);
    return o;
}

static struct json_object *get(struct json_object *o, const char *key) {
    struct json_object *v = NULL;
    assert(json_object_object_get_ex(o, key, &v));
    return v;
}

int main(void) {
    assert(!haSource);
    assert(curl_global_init(CURL_GLOBAL_DEFAULT) == CURLE_OK);
    setenv("SUPERVISOR_TOKEN", "test-secret", 1);
    char scratch[] = "tests/ha-test-data-XXXXXX";
    assert(mkdtemp(scratch));
    snprintf(dataDir, sizeof(dataDir), "%s", scratch);
    snprintf(stateFile, sizeof(stateFile), "%s/esolar.state", dataDir);
    char histDir[300];
    snprintf(histDir, sizeof(histDir), "%s/hist", dataDir);
    assert(mkdir(histDir, 0755) == 0 || errno == EEXIST);
    char configPath[300];
    snprintf(configPath, sizeof(configPath), "%s/config", dataDir);
    FILE *cfg = fopen(configPath, "w");
    assert(cfg);
    fputs("source = invalid\n", cfg);
    fclose(cfg);
    assert(loadConfig(configPath, true) < 0 && !haSource);
    cfg = fopen(configPath, "w");
    assert(cfg);
    fputs("source = home_assistant\n", cfg);
    fclose(cfg);
    assert(loadConfig(configPath, true) > 0 && haSource);
    unlink(configPath);
    int day;
    assert(getDayKey(&day));
    FILE *f = fopen(stateFile, "w");
    assert(f);
    fprintf(f, "formula=3\nday=%d\nbase=99 39 69 19 9\ngfloor=0\ngmax=0\n", day);
    fclose(f);

    struct json_object *a = fixture(0);
    assert(haValue(a, &haInv[7]) == 2000);
    addState(a, "sensor.bad", "1e999", "W");
    const HaField bad = {"sensor.bad", "bad", "W", 0};
    assert(isnan(haValue(a, &bad)));
    const HaField wrongUnit = {"sensor.solaredge_i1_ac_energy", "bad", "Wh", 0};
    assert(isnan(haValue(a, &wrongUnit)));
    json_object_put(a);

    int listener = socket(AF_INET, SOCK_STREAM, 0);
    assert(listener >= 0);
    int yes = 1;
    setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
    struct sockaddr_in addr = {.sin_family = AF_INET, .sin_port = htons(80)};
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    assert(bind(listener, (struct sockaddr *)&addr, sizeof(addr)) == 0);
    assert(listen(listener, 5) == 0);
    int modbus = socket(AF_INET, SOCK_STREAM, 0);
    assert(modbus >= 0);
    addr.sin_port = htons(1502);
    assert(bind(modbus, (struct sockaddr *)&addr, sizeof(addr)) == 0);
    assert(listen(modbus, 5) == 0);
    snprintf(invHost, sizeof(invHost), "127.0.0.1");
    pthread_t thread;
    assert(pthread_create(&thread, NULL, mockSupervisor, &listener) == 0);
    haSource = true;
    startMs = monoMs();
    histClear();
    pollAll();
    assert(dailyBase[C_AC] == 99 && dailyBase[C_CHG] == 19);
    assert(fabs(today.generated - 1) < 1e-8);
    assert(histCount == 1);
    struct json_object *j = snapshotJson(), *s = get(j, "summary");
    assert(json_object_get_double(get(s, "production_w")) == 2300);
    assert(json_object_get_double(get(s, "house_w")) == 1500);
    assert(json_object_get_double(get(s, "grid_w")) == 500);
    assert(json_object_get_double(get(s, "battery_w")) == 300);
    assert(json_object_get_double(get(json_object_array_get_idx(get(j, "inverters"), 0), "heatsink_temp_c")) == 38.5);
    assert(json_object_get_int(get(get(j, "battery"), "status")) == 3);
    json_object_put(j);

    pollAll();
    assert(histCount == 1 && dailyBase[C_CHG] == 19 && dailyLast[C_CHG] == 20);
    assert(fabs(genMax - 1) < 1e-8);
    j = snapshotJson(); s = get(j, "summary");
    assert(!get(s, "battery_w") && !get(s, "production_w") && !get(s, "solar_today_kwh"));
    assert(!get(get(j, "battery"), "status"));
    assert(!get(s, "house_w"));
    json_object_put(j);
    pollAll();
    j = snapshotJson(); s = get(j, "summary");
    assert(!get(s, "ac_output_w") && !get(s, "grid_w") && !get(s, "solar_today_kwh"));
    json_object_put(j);
    pollAll();
    assert(dailyBase[C_AC] == 99 && dailyBase[C_CHG] == 19);
    pollAll();
    assert(fabs(today.generated - 2.1) < 1e-8);
    assert(histCount == 2 && dailyBase[C_AC] == 99);
    j = snapshotJson(); s = get(j, "summary");
    assert(json_object_get_double(get(s, "production_w")) == 0);
    assert(json_object_get_double(get(s, "house_w")) == 2500);
    json_object_put(j);
    char before[512] = {0}, after[512] = {0};
    f = fopen(stateFile, "r");
    assert(f && fread(before, 1, sizeof(before) - 1, f) > 0 && fclose(f) == 0);
    assert(checkHaCounters() == 0);
    assert(checkHaCounters() == 1);
    f = fopen(stateFile, "r");
    assert(f && fread(after, 1, sizeof(after) - 1, f) > 0 && fclose(f) == 0);
    assert(!strcmp(before, after) && histCount == 2);
    assert(pthread_join(thread, NULL) == 0);
    struct pollfd noModbus = {modbus, POLLIN, 0};
    assert(poll(&noModbus, 1, 0) == 0);
    close(modbus);
    unsetenv("SUPERVISOR_TOKEN");
    pollAll();
    j = snapshotJson(); s = get(j, "summary");
    assert(!get(s, "ac_output_w") && !get(s, "battery_w") && !get(s, "solar_today_kwh"));
    assert(dailyBase[C_AC] == 99 && dailyBase[C_CHG] == 19 && histCount == 2);
    json_object_put(j);
    double jump[C_COUNT] = {200, 40.1, 70.2, 20.1, 10};
    updateDaily(jump);
    assert(isnan(today.generated) && isnan(today.delivered));
    assert(dailyBase[C_AC] == 99 && dailyLast[C_AC] == 101 && fabs(genMax - 2.1) < 1e-8);
    dailyLast[C_AC] = NAN; /* first reading after a restart */
    jump[C_AC] = 0;
    updateDaily(jump);
    assert(isnan(today.generated) && isnan(dailyLast[C_AC]) && dailyBase[C_AC] == 99);
    jump[C_AC] = 101;
    updateDaily(jump);
    assert(dailyBase[C_AC] == 99 && dailyLast[C_AC] == 101 && fabs(today.generated - 2.1) < 1e-8);
    free(latest.devices);
    unlink(stateFile);
    char histToday[300];
    snprintf(histToday, sizeof(histToday), "%s/hist-today.bin", dataDir);
    unlink(histToday);
    rmdir(histDir);
    rmdir(dataDir);
    curl_global_cleanup();
    puts("Home Assistant source tests passed");
    return 0;
}
