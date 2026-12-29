/* Test only. Preloaded into the isolated Shell to put real touchpad swipe
 * events into Clutter, because virtual input devices cannot send gestures.
 * Reads "phase fingers dx dy" lines from the FIFO named by SR_SWIPES. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

typedef struct { float x, y; } Point;
typedef struct { int phase, fingers; float dx, dy; } Swipe;

extern unsigned g_idle_add_full(int, int (*)(void *), void *, void *);
extern int64_t g_get_monotonic_time(void);
extern void *clutter_seat_get_virtual_source_pointer(void *);
extern void *clutter_event_touchpad_swipe_new(int, int64_t, void *, int, uint32_t, Point, Point, Point);
extern void clutter_event_put(void *);
extern void clutter_event_free(void *);

static void *backend;
static void *(*get_seat)(void *);

void *clutter_backend_get_default_seat(void *self)
{
    if (!get_seat) get_seat = dlsym(RTLD_NEXT, "clutter_backend_get_default_seat");
    backend = self;
    return get_seat(self);
}

static int emit(void *data)
{
    Swipe *s = data;
    if (backend) {
        Point at = {800, 450}, d = {s->dx, s->dy};
        void *event = clutter_event_touchpad_swipe_new(0, g_get_monotonic_time(),
            clutter_seat_get_virtual_source_pointer(get_seat(backend)), s->phase, s->fingers, at, d, d);
        clutter_event_put(event);
        clutter_event_free(event);
    }
    free(s);
    return 0;
}

static void *reader(void *path)
{
    FILE *f = fopen(path, "r+");
    Swipe s;
    while (f && fscanf(f, "%d %d %f %f", &s.phase, &s.fingers, &s.dx, &s.dy) == 4) {
        Swipe *copy = malloc(sizeof s);
        *copy = s;
        g_idle_add_full(0, emit, copy, NULL);
    }
    return NULL;
}

__attribute__((constructor)) static void start(void)
{
    pthread_t t;
    char *path = getenv("SR_SWIPES");
    if (path && dlsym(RTLD_DEFAULT, "clutter_event_touchpad_swipe_new"))
        pthread_create(&t, NULL, reader, path);
}
