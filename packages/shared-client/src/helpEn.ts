import type { HelpTexts } from './help';

/** English texts of «Помощь»: the topics and steps of helpRu.ts, one to one. */
export const HELP_EN: HelpTexts = {
    client: {
        title: 'For clients',
        lead: 'How to book, join the queue, move or cancel a visit.',
        chapters: { booking: 'Booking', queue: 'Live queue', visits: 'Your visits', gifts: 'Gifts and discounts', account: 'Account' },
        gives: {
            title: 'What Kelchi does for you',
            items: [
                ['Booked in a minute', 'Free times are in front of you, no calls needed'],
                ['A reminder before the visit', 'A day and two hours ahead'],
                ['Plans changed?', 'Move or cancel the visit yourself'],
            ],
        },
        topics: [
            {
                id: 'book',
                title: 'Book a time',
                steps: [
                    {
                        site: 'Find the place on the home page by its name, service or address. Or open the link you were given.',
                        app: 'Open the {home} tab and find the place by its name, service or address.',
                    },
                    'Tick one or more services and press {chooseTime}.',
                    'Choose the day and the time. Want a particular master? Pick them instead of {anyMaster}.',
                    'Check the booking and press {book}.',
                ],
                note: 'Booking for a child or a friend? Press {forOther} at the last step. You pay at the place, after the visit.',
            },
            {
                id: 'guest',
                title: 'Book without an account',
                steps: [
                    { site: 'Choose the services and the time as usual, press {book} and then {guest}.' },
                    { site: 'Enter your name and phone, tick the “I am not a robot” check and book.' },
                    { site: 'Press {guestTelegram} to get the confirmation and the reminder in Telegram.' },
                    { site: 'Press {saveLink} and send the link to yourself: it shows what is happening with the booking.' },
                ],
                note: {
                    site: 'Only the place itself can move or cancel such a booking: call or write to them. With an account you do it yourself.',
                },
            },
            {
                id: 'queue',
                title: 'Join the live queue',
                steps: [
                    'Come to the place and open its page. From a phone you can join the queue only when you are near it.',
                    'In the {liveQueue} block press {joinQueue}, then choose the services and the master.',
                    'Open {myQueue}: it shows how many people are ahead of you and about when you will be seen.',
                    {
                        site: 'When the master is free, we write to you in Telegram. Not connected? Keep the page open.',
                        app: 'When the master is free, you get a notification. Notifications are off? Keep the screen open.',
                    },
                ],
                note: 'You need an account. You can hold only one place. Changed your mind? Press {leaveQueue}. Already with the master, but your place was closed? Press {atMaster}.',
            },
            {
                id: 'tablet',
                title: 'If there is a tablet at the entrance',
                steps: [
                    'Point your phone camera at the QR code on the tablet and open the link.',
                    {
                        site: 'The first time, sign in with Google, Yandex or Telegram. After that just press {continueOnTablet}.',
                        app: 'Press {continueOnTablet}. Did a browser open instead of the app? Sign in there first: you do it once.',
                    },
                    'On the tablet choose the services and the master and press {joinQueue}.',
                    'Watch your place in the queue on your phone.',
                ],
                note: 'Already have a booking for today? You do not need the queue: the master knows you are coming.',
            },
            {
                id: 'change',
                title: 'Move or cancel a booking',
                steps: [
                    { site: 'Sign in and open {myBookings} in the menu.', app: 'Open the {cabinet} tab: all your bookings are there.' },
                    'Open the booking, press {reschedule} and choose another time.',
                    'Cannot come? Press {cancelBooking}. The place is told at once.',
                ],
                note: 'You can do it until the visit starts. A booking with a promotion or a visit package is moved by the place itself.',
            },
            {
                id: 'reminders',
                title: 'Get reminders',
                steps: [
                    { site: 'Open {myBookings}, then {profile}.', app: 'Open the {cabinet} tab and press {openProfile}.' },
                    {
                        site: 'Connect Telegram in the {signInMethods} block and turn it on in the {notifications} block.',
                        app: 'Turn on {push} or {telegramNotifications}.',
                    },
                    'Reminders come a day and two hours before the visit. In Telegram you can move or cancel the booking right away.',
                ],
                note: 'You can write “my bookings” or “cancel” to the Kelchi bot in Telegram: it shows your bookings with buttons.',
            },
            {
                id: 'again',
                title: 'Book again',
                steps: [
                    'Open a past booking and press {bookAgain}: the services and the master are filled in for you.',
                    'To avoid searching for the place every time, press the heart on its page. It appears in {favorites}.',
                ],
            },
            {
                id: 'save-visit',
                title: 'Keep a visit you came to without a booking',
                steps: [
                    'Ask the master to show {visitQr} and point your phone camera at it.',
                    {
                        site: 'Sign in with Google or Telegram and press {saveVisit}.',
                        app: 'A page opens in the browser: sign in with Google or Telegram and keep the visit.',
                    },
                    'The visit appears among your bookings: from there you can leave a review and book the same master again.',
                ],
                note: 'The QR works once: the visit goes to whoever scanned it first.',
            },
            {
                id: 'review',
                title: 'Leave a review',
                steps: [
                    'After the visit open the booking and press {review}.',
                    'Give a rating and, if you like, write a few words.',
                ],
                note: 'Only the owner of the place reads the comment. You can change your review.',
            },
            {
                id: 'sign-in',
                title: 'Cannot sign in',
                steps: [
                    {
                        site: 'Opened the link inside Instagram or another app? Google does not let people in from such windows. Press “⋯” and choose “Open in browser”.',
                    },
                    'Always sign in the same way. Another way creates a second account without your bookings.',
                    'You can add a second way to sign in to the same account: in the profile, in the {signInMethods} block.',
                ],
            },
            {
                id: 'packages',
                title: 'Visit packages and discounts',
                steps: [
                    {
                        site: 'Bought a visit package? {myBookings} shows how many visits are left, in the {myPackages} block.',
                        app: 'Bought a visit package? The {cabinet} tab shows how many visits are left, in the {myPackages} block.',
                    },
                    'Book as usual: the visit is taken off by itself when you come.',
                    'Promotions are shown on the page of the place. Book with your own account: the discount is counted by itself.',
                ],
                note: 'Packages are sold by the place itself. Kelchi takes no money.',
            },
            {
                id: 'account',
                title: 'Name, phone, deleting the account',
                steps: [
                    {
                        site: 'Change your name and phone in {profile}: it is next to {myBookings}.',
                        app: 'Change your name and phone in the profile: the {cabinet} tab, the {openProfile} button.',
                    },
                    'To delete the account, press {deleteAccount} there. You can take it back for seven days, then your personal data is erased.',
                ],
            },
            {
                id: 'find',
                title: 'Find a place nearby',
                steps: [
                    {
                        site: 'Press {map} at the bottom of any page. Allow your location to see what is near.',
                        app: 'On the {home} tab type a service, such as “haircut”, or a street.',
                    },
                    'Open a place: prices, masters, reviews, address and hours are there.',
                ],
            },
            {
                id: 'certificate',
                title: 'You were given a certificate',
                steps: [
                    'Open the link you were sent, or point the phone camera at the QR code. It shows how much is left and until which day.',
                    'Book from that very page, as usual.',
                    'Show the QR code to the master at the visit: they take off the price. What is left stays for the next time.',
                ],
                note: 'The service costs more? Pay the difference there. Do not pass the code on: whoever has it can pay with it. Lost it? Write to the place and they will give you a new one.',
            },
        ],
    },

    master: {
        title: 'For masters',
        lead: 'Bookings, shifts, the live queue, days off and earnings.',
        chapters: { start: 'Getting started', day: 'Your working day', money: 'Shift and money', time: 'Schedule and supplies' },
        gives: {
            title: 'What you get',
            items: [
                ['Clients book themselves', 'By your link and QR code, at any hour'],
                ['Never two people at one time', 'A client sees only the free times'],
                ['Your earnings at a glance', 'Your share is counted after every client'],
            ],
        },
        plan: {
            title: 'Your day in short',
            items: [
                ['In the morning', 'Open the shift and look at the bookings'],
                ['After every client', 'Add them to the shift and check the sum'],
                ['In the evening', 'Close the shift and see what you earned'],
            ],
        },
        topics: [
            {
                id: 'start',
                title: 'First sign-in',
                steps: [
                    'The owner sends you an invitation link. Open it on your own phone.',
                    'Sign in or create an account, check the name of the place and your own name, and press {accept}.',
                    {
                        site: 'Your workspace is called {work}: it is in the menu of the site.',
                        app: 'Sign in to the app with the same account: the {work} tab appears.',
                    },
                    'Do you work in two places? Accept both invitations with one account: a booking in one closes that time in the other.',
                ],
                note: 'The link works for seven days and for one person. It does not open? Ask for a new one.',
            },
            {
                id: 'bookings',
                title: 'My bookings',
                steps: [
                    {
                        site: 'Open {ownBookings}: upcoming and past visits are there.',
                        app: 'On the {work} tab find {ownBookings}: upcoming and past visits are there.',
                    },
                    'Press a booking to see the services, the time and the client’s wish.',
                    'A client arranged a visit with you directly? Open {createBooking}, choose the services and the time, enter the name and phone.',
                ],
                note: 'Only the owner or the administrator can mark that a client did not come. Tell them.',
            },
            {
                id: 'link',
                title: 'Your link and poster',
                steps: [
                    {
                        site: 'On the {staffHome} page press {shareMaster}.',
                        app: 'On the {work} tab press {shareMaster}: the website opens.',
                    },
                    'Copy the link and put it in your Instagram and WhatsApp profile: a client sees your services and free time at once.',
                    'Somebody asks when you are free? The same page has a ready answer: copy it and send it.',
                    'Print the small posters with the QR code and put one by the mirror.',
                    { site: 'Is the client next to you? On the {staffHome} page press {showQr}: they point the phone camera and book you.' },
                ],
                note: 'You move to another branch of the same place? The link and the poster stay the same.',
            },
            {
                id: 'shift',
                title: 'Shift and earnings',
                steps: [
                    {
                        site: 'At work? Open {shift} and press {openShift}. Allow access to your location: a shift opens near the branch.',
                        app: 'At work? On the {work} tab, in the {shift} block, press {openShift}. Allow access to your location: a shift opens near the branch.',
                    },
                    {
                        site: 'After each client open the {shiftClients} tab, press {addShiftClient}, pick them from the bookings or enter the name, and check the amount. Those taken with {takeClient} or from the queue get into the shift by themselves.',
                        app: 'After each client press {addShiftClient}, pick them from the bookings or enter the name, and check the amount. Those taken with {takeClient} or from the queue get into the shift by themselves.',
                    },
                    'At the end of the day press {closeShift}: you will see how much you earned.',
                    {
                        site: 'Past shifts and amounts are on the {statistics} tab.',
                        app: 'Past shifts, amounts and payouts are in {statistics}.',
                    },
                ],
                note: {
                    site: 'Not every place uses shifts. If there is no {shift} section, open the booking after the visit and press {came}.',
                    app: 'Lost the connection? Carry on: clients are kept on the phone and sent later. If the place does not use shifts, press {came} in the booking after the visit.',
                },
            },
            {
                id: 'discounts',
                title: 'A client with a package or a discount',
                steps: [
                    'Add the client to the shift as usual, from the bookings. You do not need to mark the package or the discount.',
                    'Kelchi finds them when you save the line and recounts the amount.',
                    'Asked to check the amount when you close the shift? The price has changed: look at it and close the shift again.',
                ],
                note: 'The place pays for the discount: your share is counted from the price before it.',
            },
            {
                id: 'certificates',
                title: 'A client with a gift certificate',
                steps: [
                    'Add the client to the shift as usual and save the line with the full price.',
                    {
                        site: 'Point the phone camera at the QR code of the certificate and press {certificateToShift}. Without a camera: open the client’s line, {lineCertificate}, and enter the 12 characters under the QR.',
                        app: 'Press {lineCertificate} on the line and enter the 12 characters under the QR code.',
                    },
                    'Press {applyCertificate}. Kelchi says how much was taken off and how much the guest pays.',
                ],
                note: 'Your share is counted from the full price. Tips are not paid with a certificate. Made a mistake? Remove the certificate: the sum goes back to it.',
            },
            {
                id: 'take',
                title: 'Take a client who came without a booking',
                steps: [
                    {
                        site: 'On the {staffHome} page press {takeClient} and choose the service.',
                        app: 'On the {work} tab press {takeClient} and choose the service.',
                    },
                    'The name and the phone are optional. With a phone the client goes into the client list of the place.',
                    'Show the client {visitQr}: they point the phone camera, sign in, and keep the visit. They do not want to? Close the window, the visit is already going on.',
                    'Finished? Press {done}: the service goes into the open shift with its price by itself.',
                ],
                note: 'Somebody is waiting, or a booking is near? Kelchi tells you before you begin, and you decide. While the visit goes on, nobody can book you for that time.',
            },
            {
                id: 'queue',
                title: 'Live queue',
                steps: [
                    { site: 'The queue comes first on the {staffHome} page.', app: 'The queue is on the {work} tab.' },
                    'Press {callNext}: the client gets a message that the master is ready.',
                    'The client is in the chair? Press {start}. Finished? Press {done} or go straight on with {doneNext}.',
                    'Nobody came up? Press {notCome}. Within an hour you can bring the person back with {returnToQueue}.',
                    'Someone without a phone? Press {addToQueue}.',
                ],
                note: 'The queue and the bookings share one schedule. People from the queue are placed only into the free time between bookings.',
            },
            {
                id: 'schedule',
                title: 'Schedule and days off',
                steps: [
                    {
                        site: 'Your working days and hours are in {ownSchedule}.',
                        app: 'Your working days and hours are on the {work} tab, in {ownSchedule}.',
                    },
                    'Need a day off? Press {askDayOff}, choose the dates and send the request. The answer comes as a message.',
                    'If the owner lets you choose days off yourself, tick a free day and press {takeDayOff}.',
                ],
                note: 'The owner changes the working hours. See a mistake? Tell them.',
            },
            {
                id: 'cannot',
                title: 'When you cannot take a client',
                steps: [
                    'Open the booking, press {cannotTake} and write why.',
                    'The owner or the administrator decides: give the client to another master, move the visit or cancel it.',
                    'You can take it after all? Press {canTake}.',
                ],
                note: 'Until it is decided, the client knows nothing and expects you. Warn as early as you can.',
            },
            {
                id: 'review',
                title: 'Ask for a review',
                steps: [
                    {
                        site: 'Has the visit begun? Open {ownBookings} and press {reviewQr} at it. Completed visits are on the {pastBookings} tab.',
                        app: 'Has the visit begun? On the {work} tab press {reviewQr} at it. Completed visits: {pastBookings}.',
                    },
                    'Let the client point their phone camera at the code and give a rating.',
                ],
            },
            {
                id: 'supplies',
                title: 'Out of materials',
                steps: [
                    {
                        site: 'Open {supplies}, write what to buy and press {addSupply}.',
                        app: 'On the {work} tab open {supplies}, write what to buy and press {addSupply}.',
                    },
                    'The owner sees one common list and ticks off what is bought.',
                ],
                note: 'The section is there only if the owner has turned it on.',
            },
            {
                id: 'notifications',
                title: 'Hear about new bookings',
                steps: [
                    {
                        site: 'Open {myBookings}, then {profile}, and connect Telegram in {signInMethods}.',
                        app: 'On the {cabinet} tab press {openProfile} and turn on {push} or {telegramNotifications}.',
                    },
                    'Your new bookings, moves, cancellations and answers about days off will come there.',
                ],
            },
            {
                id: 'notes',
                title: 'A note about a client',
                steps: [
                    "Open a booking and press {clientCard}: past visits and the team's notes are there.",
                    'Press {addNote} and write what will help next time, such as the shade of the dye.',
                    'Mark it {important} and it is seen before the visit, right in the booking.',
                ],
                note: 'The client does not see the notes. Do not write about health.',
            },
            {
                id: 'mistake',
                title: 'A mistake in the shift',
                steps: [
                    "While the shift is open, press the client's line, correct the sum, the payment or the tip, and save.",
                    'The shift is closed already? Tell the owner: they can open it again.',
                ],
                note: 'Forgot to close it? Kelchi closes the shift itself, but the hours may differ. Better close it the same day.',
            },
        ],
    },

    administrator: {
        title: 'For administrators',
        lead: 'The day of the branch, new bookings, the queue and the tablet. The administrator dashboard opens on the site, from a phone or a computer.',
        chapters: { start: 'Getting started', bookings: 'Bookings', queue: 'Queue', clients: 'Clients' },
        gives: {
            title: 'What you do in Kelchi',
            items: [
                ['You run the bookings of every master', 'Book, move, cancel and mark visits'],
                ['You run the live queue', 'Add a person, call the next one'],
                ['Only the owner sees the money', 'Reports, the client list and settings are theirs too'],
            ],
        },
        plan: {
            title: 'Your day in short',
            items: [
                ['In the morning', "Answer new bookings and the masters' requests"],
                ['During the day', 'Book those who call and run the queue'],
                ['In the evening', 'Mark who came and who did not'],
            ],
        },
        topics: [
            {
                id: 'start',
                title: 'First sign-in',
                steps: [
                    'The owner sends you a link. Open it and press {signIn}.',
                    'Check which place and which branches you are invited to, and press {acceptAdministrator}.',
                    'From then on open the {administratorCabinet} in the menu of the site.',
                ],
                note: 'The link works for seven days and for one person. It does not open? Ask for a new one.',
            },
            {
                id: 'day',
                title: 'The day of the branch',
                steps: [
                    'The {tabDay} tab shows the bookings of all masters for the chosen day.',
                    'A booking waits for an answer? Open it and press {confirmBooking}.',
                    'Once the visit has started, mark {attended} or {noShow}.',
                ],
                note: 'Marked the wrong thing? Only the owner can correct it. Tell them the same day.',
            },
            {
                id: 'new',
                title: 'Book a client in',
                steps: [
                    'Open the {tabNew} tab and choose the service, the master and the time.',
                    'Enter the client’s name and phone and press {submitBooking}.',
                ],
                note: 'One booking is one service. The client wants two? Make two bookings in a row.',
            },
            {
                id: 'change',
                title: 'Move, hand over, cancel',
                steps: [
                    'Open the booking and press {moveBooking}: you can change both the time and the master.',
                    'To cancel a booking, press {cancelBooking} and choose the reason. The client will see it.',
                ],
                note: 'If a message cannot reach the client, you will be asked to call them first.',
            },
            {
                id: 'phone',
                title: 'Call a client',
                steps: [
                    'A booking shows the last four digits of the number. Press {showPhone} to see all of it.',
                    'You can open up to 50 numbers a day.',
                ],
                note: 'The owner sees how many numbers you have opened.',
            },
            {
                id: 'queue',
                title: 'Live queue',
                steps: [
                    'The {tabQueue} tab shows who is with a master now and who is waiting.',
                    'Someone came without a booking? Press {addToQueue}, choose the services and the master, enter the name.',
                    '{callNext} calls a client, {doneNext} finishes the visit and calls the next one.',
                    'Nobody came up? Press {notCome}. Within an hour you can bring the person back with {returnToQueue}.',
                ],
            },
            {
                id: 'requests',
                title: 'A master cannot take a visit',
                steps: [
                    'The request of the master appears at the top of the {tabDay} tab.',
                    'Open the booking and decide: {moveDecide}, {cancelBooking} or {keepBooking}.',
                ],
                note: 'The client knows nothing until you decide. Do not put it off.',
            },
            {
                id: 'clients',
                title: 'Add a client to the list',
                steps: [
                    'On the {tabDay} tab press {addClient} and enter the name and phone.',
                    'The client appears in the owner’s list. Nothing is sent to the client.',
                ],
            },
            {
                id: 'link',
                title: 'The link and the poster for clients',
                steps: [
                    'At the bottom of the {tabDay} tab press {sharePage} and choose a branch or a master.',
                    'Somebody asks in a message when they can come? Copy the ready answer with the link and send it.',
                    'Print the poster with the QR code and put it on the counter.',
                    'Is the client at the counter? On the {tabDay} tab press {masterQr} and choose the master: the client points the phone camera and books by themselves.',
                    'For those who are already here the same page has {hallQr}: the client chooses {hallNow} or {hallTime}.',
                ],
            },
            {
                id: 'messages',
                title: 'Answer a message',
                steps: [
                    'The {tabMessages} tab is there only if clients can write to your place.',
                    'Open the conversation, read what the client asked and answer.',
                ],
            },
            {
                id: 'tablet',
                title: 'The work screen on the tablet',
                steps: [
                    'Point your phone camera at the QR code on the tablet at the entrance and press {workScreen}.',
                    'Choose the number the tablet shows right now: the queue of the branch opens.',
                    'Finished? Press {workClose} on your phone. After three minutes without a touch the screen closes by itself.',
                ],
                more: 'reception',
            },
            {
                id: 'limits',
                title: 'What an administrator does not see',
                steps: [
                    'Money, reports, the list of clients, schedules and settings are open only to the owner.',
                    'A client wants to buy a visit package? The owner sells it.',
                    'No longer work here? Press {leaveRole} at the bottom of the page.',
                ],
            },
            {
                id: 'notifications',
                title: 'Hear about news at once',
                steps: [
                    'Open {myBookings} in the menu, then {profile}, and connect Telegram in {signInMethods}.',
                    "The bookings of your branch, moves, cancellations and the masters' requests will come there.",
                ],
                note: "These messages do not show the client's number: open it in the booking.",
            },
        ],
    },

    owner: {
        title: 'For owners',
        lead: {
            site: 'Add your business, open online booking, set up the team and see the money.',
            app: 'Add your business, open online booking, set up the team and see the money. All the sections open on the {business} tab.',
        },
        chapters: { start: 'Getting started', team: 'Services and team', bookings: 'Bookings and queue', clients: 'Clients', money: 'Money', control: 'Reports and settings' },
        gives: {
            title: 'What you get',
            items: [
                ['Clients book themselves', 'By a link, without calls and messages'],
                ['The whole team in one calendar', 'Masters, administrator, queue and days off'],
                ['The money is counted', "Revenue, cash and each master's share"],
            ],
        },
        plan: {
            title: 'Where to start',
            items: [
                ['Today', 'Branch, services, masters and schedule'],
                ['Tomorrow', 'The link in Instagram and WhatsApp, a poster at the door'],
                ['In a week', 'Read the first report and hide the sections you do not need'],
            ],
        },
        topics: [
            {
                id: 'apply',
                title: 'Add your business',
                steps: [
                    {
                        site: 'Open {connectBusiness}, tell us what you do and send the application.',
                        app: 'On the {cabinet} tab press {connectBusiness}, tell us what you do and send the application.',
                    },
                    'Press {connectTelegram}: the answer comes there. We usually answer within a day.',
                    {
                        site: 'When you see {approved}, open {business} in the menu of the site.',
                        app: 'When you see {approved}, the {business} tab appears.',
                    },
                ],
            },
            {
                id: 'launch',
                title: 'Open online booking',
                steps: [
                    {
                        site: 'On the first page of the dashboard follow the steps of {launch}: branch and hours, services, masters, schedule.',
                        app: 'On the {business} tab follow the steps of {launch}: branch and hours, services, masters, schedule.',
                    },
                    'You see clients yourself? Press {selfMaster}: you get a master card with the services and the hours of the branch.',
                    'When everything is ready, the {bookingLink} block appears. Send the link to your first clients.',
                ],
                note: 'Do not worry about mistakes: everything can be changed on any day.',
            },
            {
                id: 'link',
                title: 'The link, the poster and the texts for clients',
                steps: [
                    {
                        site: 'Find the {bookingLink} block on the first page of the dashboard.',
                        app: 'Open {overview} and find the {bookingLink} block.',
                    },
                    'Press {copyLink} and put the link in your Instagram, WhatsApp and 2GIS profiles.',
                    {
                        site: 'Press {shareOpen}: a poster with your name and ready answers to clients are there.',
                        app: 'Press {shareOpen}: the website opens, with a poster with your name and ready answers to clients.',
                    },
                    'Hang the large poster at the entrance and put the small ones by the mirrors.',
                    { site: 'For those who are already here choose {hallQr} at the top of that page and hang it in the hall: the client points the camera and chooses {hallNow} or {hallTime}.' },
                ],
                note: 'Every master has their own link, poster and QR code. Choose the master at the top of that page, or let them open it themselves: {shareMaster} in their workspace.',
            },
            {
                id: 'services',
                title: 'Services and prices',
                steps: [
                    'Open {services} and press {addService}. Or tick what you need in the {templates} list.',
                    'Enter the name, the duration and the price. Does the price vary? Fill in {priceTo} as well.',
                    'Press {markMasters} and choose who does this service.',
                ],
                note: 'Free time is counted from the duration. Better to add five minutes than to keep the next client waiting.',
            },
            {
                id: 'branches',
                title: 'Branches',
                steps: [
                    'Open {branches} and press {addBranch}: enter the name and the address, mark the entrance on the map and choose the opening hours.',
                    'Do you go to clients yourself? Tick {noAddress}.',
                    {
                        site: 'Breaks, different hours on different days and the branch’s own phone are set inside it: press {editBranch}.',
                        app: 'Breaks, different hours on different days and the branch’s own phone are set inside it: press the branch in the list.',
                    },
                    'More than one branch? In each service tick where it is done. A client chooses the branch first, then the service.',
                ],
                note: 'At first you can open one branch. Need more? Write to us.',
            },
            {
                id: 'team',
                title: 'Masters',
                steps: [
                    'Open {staff} and press {addMaster}: enter the name and tick the services.',
                    'For a master to see their own bookings, open their card, press {inviteMaster} and send them the link.',
                    'Set the master’s share and hourly rate in the same card.',
                    'Does the master also work somewhere else? Let them accept both invitations with one account. A booking there closes that time here: you see that it is taken, but not by whom or where.',
                    'A master has left? Press {dismiss} in the card. The bookings, the history and the payouts stay.',
                ],
                note: 'A master can work without an account: you or the administrator keep their bookings.',
            },
            {
                id: 'administrator',
                title: 'Administrator',
                steps: [
                    {
                        site: 'Open {staff} and press {inviteAdministrator} in the {administrators} block.',
                        app: 'Administrators are invited on the site kelchi.kg: the {staff} section, the block with administrators.',
                    },
                    { site: 'Choose the person and the branches and press {createLink}.' },
                    { site: 'Copy the link and send it yourself: Kelchi does not write to anyone.' },
                ],
                note: 'An administrator keeps the bookings and the queue but does not see money, reports or the list of clients.',
                more: 'administrator',
            },
            {
                id: 'schedule',
                title: 'Schedule, days off, holidays',
                steps: [
                    'Open {schedule}: the week of the whole team is there.',
                    'Press a master’s day to change the hours or to mark that they are not working.',
                    'A holiday or repairs? Open {closeBranch}, choose the days and write the reason: clients will see it.',
                    'Masters’ requests for days off come there too.',
                ],
                note: 'If there are bookings on those days, you will be shown each of them and offered what to do.',
            },
            {
                id: 'bookings',
                title: 'Bookings',
                steps: [
                    'Open {bookings}: the day by masters and the full list are there.',
                    'A client called? Press {newBooking} and choose the services, the master and the time.',
                    'A booking waits for an answer? Press {confirm}. After the visit mark {attended} or {noShow}.',
                    'Inside a booking you can move it, give it to another master or cancel it with a reason.',
                ],
                note: 'Marked the wrong thing? Press {correct} in the booking. The button is there while the mark can still be corrected.',
            },
            {
                id: 'queue',
                title: 'Live queue',
                steps: [
                    'Open {settings}, the {liveQueue} block, and choose who adds people to the queue: only the team, or clients too.',
                    'The queue itself is in {bookings}, on the {liveQueue} tab: who is with a master, who is waiting, whom to call.',
                    'A master is free and somebody has walked in? The master presses {takeClient} in their workspace. The queue does not have to be on for that.',
                    'Masters run their own queue from their phones.',
                ],
                note: 'A client with a booking does not lose their time: people from the queue are placed only into free gaps.',
            },
            {
                id: 'clients',
                title: 'Clients',
                steps: [
                    'Clients appear in {clients} by themselves, after their first booking.',
                    'Have your own list? Press {importClients} and choose a CSV file with names and phones. Kelchi will not write to these people.',
                    'A client’s card shows visits, no-shows and notes.',
                ],
                note: 'Do not write about a client’s health in the notes.',
            },
            {
                id: 'packages',
                title: 'Visit packages',
                steps: [
                    'Open {settings}, the {sections} block, and turn on {visitPackages}: the section appears in the menu.',
                    'Open it and press {createPackage}: enter the name, the number of visits, how long it lasts and the price. Without a price it is a club card: a discount on every visit.',
                    'A client is buying? Open their card in {clients} and press {sellPackage}. The client pays you directly, Kelchi only records it.',
                    'After that visits are taken off by themselves: when you mark {attended} or the master closes the shift.',
                ],
                note: 'A package can be sold only to a client with a Kelchi account: they see how many visits are left.',
            },
            {
                id: 'certificates',
                title: 'Gift certificates',
                steps: [
                    'Open {settings}, the {sections} block, and turn on {giftCertificates}: the section appears in the menu.',
                    'Open it and press {sellCertificate}: choose the sum and how it was paid, and enter who the gift is for. The buyer pays you directly, Kelchi only records it.',
                    {
                        site: 'Send the picture with the QR code or print it. The QR shows the guest what is left and lets them book.',
                        app: 'Send the link, or open the picture with the QR code and print it. The QR shows the guest what is left and lets them book.',
                    },
                    'The guest has come? The master takes the price off in the shift. What is left waits for the next visit, and if the service costs more, the guest pays the rest.',
                    'Lost, ran out of time or changed their mind? Open the certificate in the list: {certificateLost}, {certificateExtend} and {certificateRefund} are there.',
                ],
                note: 'A certificate is good for a year in all your branches. Its sale is not revenue: revenue and the master’s share appear on the day of the visit. {finance} shows how much you still owe guests.',
            },
            {
                id: 'promotions',
                title: 'Promotions',
                steps: [
                    {
                        site: 'In {branches} press {editBranch} next to a branch, then {addPromotion} in the {branchPromotions} block.',
                        app: 'Open {branches}, choose a branch, open {branchPromotions} and press {addPromotion}.',
                    },
                    'Choose {firstVisitDiscount} or {everyNth}, enter the percent or the number of visits and a name.',
                    'Clients see the promotion on your page, and Kelchi counts the discount by itself.',
                    'Is the promotion over? Press {stopPromotion} next to it.',
                ],
                note: 'Discounts work for clients with an account. You pay for them: the master’s share is counted from the price before the discount.',
            },
            {
                id: 'money',
                title: 'Shifts, cash and payouts',
                steps: [
                    'Masters open a shift, add clients and close it. {finance} counts the revenue and everyone’s share.',
                    '{cash} shows how much money should be in the till.',
                    'Paid a master? Open {payouts} and press {recordPayout}.',
                ],
                note: 'Kelchi does not take payments, it only counts. The client pays you directly.',
            },
            {
                id: 'reports',
                title: 'Reports',
                steps: [
                    'Open {reports} and choose the period.',
                    'You see how many bookings there were, how busy the masters are, which services are taken most and how many clients came back.',
                ],
            },
            {
                id: 'reviews',
                title: 'Reviews',
                steps: [
                    'Two hours after a visit Kelchi asks the client for a rating by itself. You do not have to do anything.',
                    'Is the client still with you? The master can show them {reviewQr}: the button appears in their workspace as soon as the visit begins.',
                    'Read the reviews in the master’s card: {staff}, the master’s name, the {masterReviews} block.',
                    'Do not want Kelchi to ask for ratings? Open {settings}, the {clientReviews} block, and turn it off.',
                ],
                note: 'Clients see the rating once there are three reviews.',
            },
            {
                id: 'supplies',
                title: 'Supplies',
                steps: [
                    'Open {settings}, the {sections} block, and turn on {manageSupplies}: the section appears in your menu and in the masters’.',
                    'Masters write down what has run out or is about to. You get one list for the branch.',
                    'Going shopping? Press {startShopping} and tick what you have bought.',
                    'Done? Press {finishShopping}. What you did not find stays on the list for next time.',
                ],
                note: 'Set a date for the purchase, and a reminder comes to the masters and to you at 18:00 the day before.',
            },
            {
                id: 'sections',
                title: 'Hide what you do not need',
                steps: [
                    'Open {settings}, the {sections} block.',
                    'Switch off what you do not use and confirm with {turnOff}. The section disappears from your menu and from the masters’.',
                ],
                note: 'The data is kept, and the section can be turned on again.',
            },
            {
                id: 'notifications',
                title: 'Hear about new bookings',
                steps: [
                    {
                        site: 'Open {myBookings}, then {profile}, and connect Telegram in the {signInMethods} block.',
                        app: 'On the {cabinet} tab press {openProfile} and turn on {push} or {telegramNotifications}.',
                    },
                    'New bookings, moves, cancellations and masters’ requests come there.',
                ],
                note: 'Each message comes once. Is Telegram connected? Then we do not repeat it in the app and by e-mail.',
            },
            {
                id: 'tablet',
                title: 'The tablet at the entrance',
                steps: [
                    'A visitor points their phone camera at the code and joins the queue on the tablet. Nobody goes past the system.',
                    'How to connect and place the tablet is in a separate guide.',
                ],
                more: 'reception',
            },
            {
                id: 'page',
                title: 'Your page: photos and contacts',
                steps: [
                    'Open {settings}. In {aboutBusiness} upload your logo and write a few words about yourself.',
                    'In {cover} put a wide photo of the room or the entrance: it is seen first.',
                    'In {contacts} give a phone and WhatsApp for clients. Nobody sees your own number.',
                    'In {audience} mark whom you serve: women, men or everyone.',
                ],
                note: 'Want the page to open only by your link and stay out of the catalog? Write to us.',
            },
            {
                id: 'join',
                title: 'Requests to join the team',
                steps: [
                    'A person can ask to join you: they press {joinBusiness} and choose your place.',
                    'Open {teamRequests}, see who it is, and accept or decline.',
                ],
                note: "It is faster to invite them yourself: the link is in the master's card.",
            },
            {
                id: 'days-off',
                title: 'Masters pick their days off',
                steps: [
                    'Open {schedule}, then {daysOffSettings}.',
                    'Turn on {daysOffEnabled} and set how many days off they may take.',
                    'A master marks a free day alone. Kelchi makes sure that not everyone leaves at once.',
                ],
                note: 'Not turned on? Then a master asks for a day off and you decide.',
            },
            {
                id: 'requests',
                title: 'Who cancels bookings',
                steps: [
                    'A master cannot take a client? They press {cannotTake} and you get a message.',
                    'Open the booking and decide: hand it to another master, move it, cancel it or keep it.',
                    'Do you trust masters to cancel? Open {settings}, the block {whoCancels}.',
                ],
                note: 'The client always sees the reason, and the booking shows who cancelled it.',
            },
            {
                id: 'notes',
                title: 'Notes about a client',
                steps: [
                    'Open the card in {clients} or from a booking.',
                    'Press {addNote}: the favorite master, a colour, habits.',
                    'Mark it {important} and the master sees it before the visit.',
                ],
                note: 'The client does not see the notes.',
            },
            {
                id: 'shift-fix',
                title: "Correct a master's shift",
                steps: [
                    'Open {staff}, choose the master and press {staffFinance}.',
                    'The shift is closed but a sum is wrong? Choose the day, press {reopenShift}, correct the line and close the shift again.',
                    'Do masters open shifts away from work? Check the distance: {settings}, the block {shiftDistance}.',
                ],
            },
            {
                id: 'digest',
                title: 'The week in review',
                steps: [
                    'Every Monday morning you get a summary: bookings, no-shows and clients who have not come for a while.',
                    'Choose where to send it in {settings}, the block {digest}.',
                ],
            },
            {
                id: 'tariff',
                title: 'Plan and payment',
                steps: [
                    'Open {tariff}: your plan, its limits and invoices are there.',
                    'Until the plans start, everything is free. There is nothing to pay.',
                ],
            },
        ],
    },

    reception: {
        title: 'The tablet at the entrance',
        lead: 'A visitor points their phone camera at the code and joins the queue on the tablet. Staff open their work screen on it.',
        chapters: { setup: 'Setting up', daily: 'Every day', trouble: 'Trouble' },
        gives: {
            title: 'Why have a tablet',
            items: [
                ['Nobody is missed', 'Every visitor is in the system'],
                ['Everyone sees the queue', 'People see their place on their phone'],
                ['Strangers open nothing', "The work screen opens only from a colleague's phone"],
            ],
        },
        topics: [
            {
                id: 'connect',
                title: 'Connect the tablet',
                steps: [
                    'In the owner’s dashboard open {settings} and check that {liveQueue} is not turned off.',
                    'On the tablet open kelchi.kg/reception in the browser and press {showCode}.',
                    'In the owner’s dashboard open {reception}, then {tablets}, press {connectTablet}, enter the code and choose the branch.',
                    'In a few seconds the QR code appears on the tablet.',
                ],
                note: 'The code works for ten minutes. A branch can have two tablets. No {reception} in the menu? Write to us and we will turn it on.',
            },
            {
                id: 'place',
                title: 'Place the tablet',
                steps: [
                    'Keep it on the charger and connect it to Wi-Fi.',
                    'Pin the page to the screen so that nobody closes it: it is “Guided Access” on an iPad and “App pinning” on Android.',
                    'Put the tablet at the entrance where it is easy to point a phone at the code.',
                ],
            },
            {
                id: 'visitor',
                title: 'What a visitor does',
                steps: [
                    'Points the phone camera at the QR code and opens the link.',
                    'The first time, signs in with Google, Yandex or Telegram. After that just presses {continueOnTablet}.',
                    'Chooses the services and the master on the tablet and presses {joinQueue}.',
                    'Sees their place in the queue on the phone.',
                ],
                note: 'After a minute without a touch the tablet hides the person’s name and shows the code again.',
            },
            {
                id: 'booked',
                title: 'Who does not need the queue',
                steps: [
                    'Whoever booked in advance just waits for their time. If they point the camera at the code, the phone shows their booking.',
                    'Someone has no phone or does not want to sign in? Staff add them with {addToQueue}.',
                ],
            },
            {
                id: 'staff',
                title: 'The work screen for staff',
                steps: [
                    'Point your phone camera at the same QR code and press {workScreen}.',
                    'Choose the number the tablet shows right now.',
                    'The queue of the branch opens: call, start, finish, add a person.',
                    'Finished? Press {workClose} on your phone. After three minutes without a touch the screen closes by itself.',
                ],
                note: 'The owner decides who can open the work screen: {reception}, {tablets}, {addPerson}. The administrator of the branch always can.',
            },
            {
                id: 'trouble',
                title: 'If something is wrong',
                steps: [
                    'It says there is no connection instead of the code? Check the Wi-Fi. The code comes back by itself.',
                    'The tablet asks to be connected? Press {showCode} and connect it once more.',
                    'Lost the tablet? In the owner’s dashboard open {reception}, then {tablets}, and press {disconnectTablet}.',
                ],
            },
        ],
    },
};
