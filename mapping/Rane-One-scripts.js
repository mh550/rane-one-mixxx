// Rane One (MK1) glue between Mixxx and the platter core (rane-one-platter.js, loaded first), built on Mixxx's
// Components library (midi-components-0.0.js). M6 in progress: the deck buttons are mapped (M6-03, the M6 plan's
// control table, docs/plans/2026-10-24-M6-mapping.md); nothing here sends to the controller (D9: no outputs, no
// MIDI send calls, no component has a `midi` option).

var RaneOne = {};

// Wraps a handler so it never throws into Mixxx: an exception is swallowed and logged once per handler name, at
// Warning level so it shows in Mixxx's default log. Every function Mixxx calls (init, shutdown, input handlers)
// is built with it. TODO(M7): platter handlers also need a fallback here (scratch off, play at the pitch
// fader's rate), per CLAUDE.md.
RaneOne.guard = function(name, handler) {
    const guarded = function() {
        try {
            return handler.apply(this, arguments);
        } catch (e) {
            if (!RaneOne.guard.failed[name]) {
                RaneOne.guard.failed[name] = true;
                try {
                    console.warn("RaneOne: " + name + " failed: " + e);
                } catch (ignored) {
                    // Logging is best effort; the handler still must not throw.
                }
            }
            return undefined;
        }
    };
    guarded.guarded = true;
    return guarded;
};
RaneOne.guard.failed = {};

// Messages accepted without changing any Mixxx control (the plan's `no-op (counted)` rows), by status kind, channel
// and number as the plan's table writes them: "90 ch 1 43".
RaneOne.counts = {};
RaneOne.count = function(status, control) {
    const name = (status & 0xf0).toString(16).toUpperCase() + " ch " + ((status & 0x0f) + 1) + " " + control;
    RaneOne.counts[name] = (RaneOne.counts[name] || 0) + 1;
};

RaneOne.noop = RaneOne.guard("noop", function(channel, control, value, status) {
    RaneOne.count(status, control);
});

// The One releases buttons with real note-offs (0x8n) and reports some states as 0x9n value 0 (M6-01 discovery).
RaneOne.isPress = function(status, value) {
    return (status & 0xf0) === 0x90 && value > 0;
};

// Calls fn(obj, path) for every object under root (containers, layered buttons and their layers, arrays), each
// once, parents before children.
RaneOne.forEachObject = function(root, path, fn) {
    const seen = [];
    const walk = function(obj, at) {
        if (obj === null || typeof obj !== "object" || obj === RaneOne || seen.indexOf(obj) !== -1) {
            return;
        }
        seen.push(obj);
        fn(obj, at);
        Object.keys(obj).forEach(function(key) {
            walk(obj[key], at + "." + key);
        });
    };
    walk(root, path);
};

// Wraps every component `input` under root with RaneOne.guard, named by its path ("deck1.cue.input"), so no input
// Mixxx calls can throw (CLAUDE.md). Inputs already guarded are left alone; RaneOne.shift runs it again on what it
// shifted, since a Components shift() may swap a component's input. Note: a wrapped input is no longer
// Button.prototype.input, so ComponentContainer.shift() won't zero a held Components push Button: the same-note
// containers hold only components that track their own held key.
RaneOne.guardInputs = function(root, path) {
    RaneOne.forEachObject(root, path, function(obj, at) {
        if (typeof obj.input === "function" && !obj.input.guarded) {
            const raw = obj.input;
            obj.input = RaneOne.guard(at + ".input", function() {
                return raw.apply(this, arguments);
            });
        }
    });
};

// Releases every press still held under root (layered buttons, push buttons), as a note-off would: a hot reload or
// a controller drop must not leave a pitch bend or a censor on.
RaneOne.releaseAll = function(root, path) {
    RaneOne.forEachObject(root, path, function(obj) {
        if ((obj.held || obj.heldKey) && typeof obj.input === "function") {
            obj.input(0, obj.note, 0, 0x80, undefined);
        }
    });
};

// Shift (note 50 ch 16). Most deck buttons send their own Shift note (the One applies Shift itself) and ignore
// this; the same-note buttons (Play, the pitch bends; later the pad modes) live in each deck's `sameNote`
// container, the only thing shifted here. RaneOne.shifted is read by the strip (D34, M6-04).
RaneOne.shifted = false;
RaneOne.shift = {
    input: RaneOne.guard("shift.input", function(channel, control, value, status) {
        RaneOne.shifted = RaneOne.isPress(status, value);
        ["deck1", "deck2"].forEach(function(name) {
            const container = RaneOne[name] && RaneOne[name].sameNote;
            if (!container) {
                return;
            }
            if (RaneOne.shifted) {
                container.shift();
            } else {
                container.unshift();
            }
            RaneOne.guardInputs(container, name + ".sameNote");
        });
    }),
};

// The component classes need Mixxx's Components library, so they are defined at init rather than when the file
// loads (the safety tests load this file without it).
RaneOne.defineComponents = RaneOne.guard("defineComponents", function() {
    if (RaneOne.Deck) {
        return;
    }
    const Component = components.Component;
    const Button = components.Button;
    const subclass = function(Parent, methods) {
        const Class = function(options) {
            Parent.call(this, options);
        };
        Class.prototype = Object.assign(Object.create(Parent.prototype), {outConnect: false}, methods);
        Class.prototype.constructor = Class;
        return Class;
    };

    // Components' Button, but a note-off (0x8n) is a release whatever its value.
    RaneOne.Button = subclass(Button, {
        isPress: function(channel, control, value, status) {
            return RaneOne.isPress(status, value);
        },
    });

    // One physical button the One reports on two notes: `note` alone, `shiftNote` with Shift held. A press picks
    // its layer by the note; the release ends that press whichever of the two notes it comes on (03: Shift+Back
    // on note 18 is released as note 7 when Shift is let go first), with value 0 so the layer's Components see a
    // release. A release with no press is ignored.
    RaneOne.Layered = subclass(Component, {
        held: null,
        input: function(channel, control, value, status, group) {
            if (RaneOne.isPress(status, value)) {
                if (this.held) {
                    this.held.input(channel, control, 0, 0x80 | channel, group);
                }
                this.held = control === this.shiftNote ? this.shifted : control === this.note ? this.unshifted : null;
                if (this.held) {
                    this.held.input(channel, control, value, status, group);
                }
            } else if (this.held) {
                const layer = this.held;
                this.held = null;
                layer.input(channel, control, 0, status, group);
            }
        },
    });

    // Sets a Mixxx push control to 1 on press and the same control back to 0 on release, even when the key a press
    // picks has changed by then (pressKey: Shift for the pitch bends, loop_enabled for the auto loop).
    RaneOne.PushButton = subclass(Component, {
        heldKey: null,
        pressKey: function() {
            return this.inKey;
        },
        input: function(channel, control, value, status) {
            if (this.heldKey) {
                engine.setValue(this.group, this.heldKey, 0);
                this.heldKey = null;
            }
            if (RaneOne.isPress(status, value)) {
                this.heldKey = this.pressKey();
                engine.setValue(this.group, this.heldKey, 1);
            }
        },
    });

    // A pitch bend button: `rate_temp_up`/`_down`, `_small` with Shift (D31). Same note either way, so it lives in
    // the deck's sameNote container and takes shift()/unshift().
    RaneOne.BendButton = subclass(RaneOne.PushButton, {
        shift: function() {
            this.isShifted = true;
        },
        unshift: function() {
            this.isShifted = false;
        },
        pressKey: function() {
            return this.inKey + (this.isShifted ? "_small" : "");
        },
    });

    // Auto loop (note 63 on ch 5/6): with a loop on (loop_enabled), reloop_toggle ends it; else beatloop_activate
    // sets a new one at the current beatloop size (the M6 plan's row). A loop that was set and exited is not
    // re-entered: that is Shift+auto loop (reloop_toggle).
    RaneOne.AutoLoop = subclass(RaneOne.PushButton, {
        pressKey: function() {
            return engine.getValue(this.group, "loop_enabled") ? "reloop_toggle" : "beatloop_activate";
        },
    });

    // Sets inKey to `value` on press (Shift+Sync: sync_enabled 0).
    RaneOne.SetButton = subclass(Component, {
        input: function(channel, control, value, status) {
            if (RaneOne.isPress(status, value)) {
                engine.setValue(this.group, this.inKey, this.value);
            }
        },
    });

    // Shift+pad parameter: beatjump_size × factor on press, kept within Mixxx's 1/32–512 beats.
    RaneOne.BeatjumpSize = subclass(Component, {
        input: function(channel, control, value, status) {
            if (RaneOne.isPress(status, value)) {
                const size = engine.getValue(this.group, "beatjump_size") * this.factor;
                engine.setValue(this.group, "beatjump_size", Math.min(512, Math.max(1 / 32, size)));
            }
        },
    });

    // Shift+Reverse, the censor: reverseroll while held. Mixxx 2.5.6 (RateControl::slotReverseRollActivate) sets
    // reverse and slip_enabled to 1 on the press and to 0 on the release, inside the setValue; this writes back
    // the values the deck had before, so a latched Reverse (D29) or Slip survives the censor.
    RaneOne.ReverseRoll = subclass(RaneOne.PushButton, {
        input: function(channel, control, value, status) {
            const wasHeld = !!this.heldKey;
            if (RaneOne.isPress(status, value) && !wasHeld) {
                this.before = [engine.getValue(this.group, "reverse"), engine.getValue(this.group, "slip_enabled")];
            }
            RaneOne.PushButton.prototype.input.call(this, channel, control, value, status);
            if (wasHeld && !this.heldKey && this.before) {
                engine.setValue(this.group, "reverse", this.before[0]);
                engine.setValue(this.group, "slip_enabled", this.before[1]);
                this.before = null;
            }
        },
    });

    // A message with no Mixxx control: counted (RaneOne.count).
    RaneOne.Counted = subclass(Component, {
        input: function(channel, control, value, status) {
            RaneOne.count(status, control);
        },
    });

    // Shift+Slip: the One's motor-off mode (take 25, Michael's answer 1). No Mixxx control: flips the deck's
    // motorOff for M7, and counts.
    RaneOne.MotorOffButton = subclass(RaneOne.Counted, {
        input: function(channel, control, value, status) {
            RaneOne.count(status, control);
            if (RaneOne.isPress(status, value)) {
                this.deck.motorOff = !this.deck.motorOff;
            }
        },
    });

    // One deck: its rows on channel n (1/2) and n + 4 (5/6), as the M6 plan's control table gives them (Shift
    // layers: D31; library buttons: D33). Every button is press-only or momentary; push controls get their 0 on
    // the release, as Components' push Button does. Mixer rows on the deck channels belong to RaneOne.Mixer.
    RaneOne.Deck = function(n) {
        components.Deck.call(this, [n]);
        const group = "[Channel" + n + "]";
        const push = function(key, g) {
            return new RaneOne.Button({group: g || group, inKey: key});
        };
        const toggle = function(key, g) {
            return new RaneOne.Button({group: g || group, inKey: key, type: Button.prototype.types.toggle});
        };
        const layered = function(note, shiftNote, unshifted, shifted) {
            return new RaneOne.Layered({note: note, shiftNote: shiftNote, unshifted: unshifted, shifted: shifted});
        };
        this.motorOff = false;

        // Channel n. Play is a plain toggle: Shift+Play = Play (D31; Components' PlayButton would make it reverse).
        this.sameNote = new components.ComponentContainer({
            play: toggle("play"),
            bendUp: new RaneOne.BendButton({group: group, inKey: "rate_temp_up"}),
            bendDown: new RaneOne.BendButton({group: group, inKey: "rate_temp_down"}),
        });
        this.cue = layered(1, 5, new components.CueButton({group: group, outConnect: false}), push("start"));
        this.sync = layered(2, 3, new components.SyncButton({group: group, outConnect: false}),
            new RaneOne.SetButton({group: group, inKey: "sync_enabled", value: 0}));
        this.load = layered(6, 8, push("LoadSelectedTrack"), push("LoadSelectedTrack"));
        this.back = layered(7, 18, push("MoveFocusBackward", "[Library]"), toggle("show_maximized_library", "[Skin]"));
        // Range changes nothing on the motor and must not touch rateRange (D27); Shift+Range is key lock.
        this.range = layered(43, 13, new RaneOne.Counted({}), toggle("keylock"));
        // Note 16 as the reverse pad is UNVERIFIED (round 2 step 4).
        this.reverse = layered(16, 17, toggle("reverse"), new RaneOne.ReverseRoll({group: group, inKey: "reverseroll"}));

        // Channel n + 4.
        this.slip = layered(9, 10, toggle("slip_enabled"), new RaneOne.MotorOffButton({deck: this}));
        this.padParamLeft = layered(40, 42, push("beatjump_backward"), new RaneOne.BeatjumpSize({group: group, factor: 0.5}));
        this.padParamRight = layered(41, 43, push("beatjump_forward"), new RaneOne.BeatjumpSize({group: group, factor: 2}));
        this.loopHalve = layered(52, 54, push("loop_halve"), push("loop_in"));
        this.loopDouble = layered(53, 55, push("loop_double"), push("loop_out"));
        this.autoLoop = layered(63, 65, new RaneOne.AutoLoop({group: group}), push("reloop_toggle"));
    };
    RaneOne.Deck.prototype = Object.create(components.Deck.prototype);
    RaneOne.Deck.prototype.constructor = RaneOne.Deck;
});

RaneOne.init = RaneOne.guard("init", function(id) {
    console.log("RaneOne: init " + id);
    RaneOne.defineComponents();
    RaneOne.deck1 = new RaneOne.Deck(1);
    RaneOne.deck2 = new RaneOne.Deck(2);
    RaneOne.guardInputs(RaneOne.deck1, "deck1");
    RaneOne.guardInputs(RaneOne.deck2, "deck2");
});

RaneOne.shutdown = RaneOne.guard("shutdown", function() {
    console.log("RaneOne: shutdown");
    RaneOne.releaseAll(RaneOne.deck1, "deck1");
    RaneOne.releaseAll(RaneOne.deck2, "deck2");
});
